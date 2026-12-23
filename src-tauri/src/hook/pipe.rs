//! Servidor de la tubería con nombre. Espera conexiones por eventos (sin sondeos).

use std::io;

use tokio::io::AsyncReadExt;
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};

use super::{Message, MAX_MESSAGE};

/// Crea la primera instancia de la tubería. Si ya existe (otro Kuro abierto),
/// falla: así se sabe que esta ejecución sobra. Debe llamarse dentro del runtime.
pub fn bind(name: &str) -> io::Result<NamedPipeServer> {
    ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(name)
}

/// Atiende conexiones para siempre y pasa cada mensaje válido a `on_message`.
pub async fn serve(
    name: String,
    mut server: NamedPipeServer,
    on_message: impl Fn(Message) + Send + Sync + Clone + 'static,
) {
    loop {
        let connected = server.connect().await.is_ok();
        // La siguiente instancia se crea antes de atender esta, para no rechazar clientes.
        // Si la conexión falló (el cliente se fue antes), esta instancia ya no sirve y
        // también se cambia por una nueva: reintentar con ella sería un bucle sin fin.
        let next = match ServerOptions::new().reject_remote_clients(true).create(&name) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("tubería: no se pudo crear otra instancia: {e}");
                return;
            }
        };
        let conn = std::mem::replace(&mut server, next);
        if !connected {
            continue;
        }
        let on_message = on_message.clone();
        tokio::spawn(async move {
            let mut buf = Vec::new();
            // Al cerrar el cliente puede llegar "broken pipe": lo leído hasta ahí vale.
            let _ = conn.take(MAX_MESSAGE).read_to_end(&mut buf).await;
            match Message::decode(&buf) {
                Ok(m) => on_message(m),
                Err(e) => eprintln!("tubería: mensaje no válido: {e}"),
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hook::send_to;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn el_servidor_recibe_lo_que_manda_el_cliente_y_es_unico() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let name = format!(r"\\.\pipe\kuro-test-{}", std::process::id());
        let server = rt.block_on(async { bind(&name) }).unwrap();
        // Una segunda "primera instancia" falla: es la instancia única.
        assert!(rt.block_on(async { bind(&name) }).is_err());

        let (tx, rx) = mpsc::channel();
        rt.spawn(serve(name.clone(), server, move |m| {
            let _ = tx.send(m);
        }));
        for _ in 0..3 {
            send_to(&name, &Message::Activate).unwrap();
            let got = rx.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(got, Message::Activate);
        }
    }
}
