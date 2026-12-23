//! Agrupa la salida de la shell antes de mandarla a la interfaz.
//!
//! ConPTY suelta la salida en muchos trozos pequeños y Tauri ejecuta un script por cada
//! mensaje: sin agrupar, una salida larga dejaba en la página más de 100 MB de basura.
//! Lo corto que llega tras un rato de calma sale al momento (el eco de una tecla no
//! espera); lo demás se junta y sale como mucho una vez cada pocos milisegundos.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// Espera mínima entre dos envíos: medio fotograma a 60 Hz.
const GAP: Duration = Duration::from_millis(8);
/// Más que esto no es el eco de una tecla, sino el principio de algo largo (por ejemplo,
/// un programa que redibuja la pantalla): se espera un poco para no mandarlo en dos veces.
const SHORT: usize = 256;
const GATHER: Duration = Duration::from_millis(3);
/// Con tanto pendiente, el lector espera (y con él, la shell) en vez de acumular más.
const MAX_PENDING: usize = 1024 * 1024;

#[derive(Default)]
struct State {
    pending: String,
    /// El lector terminó: no llegará nada más.
    ended: bool,
    /// La interfaz ya no escucha: no hay que mandar nada más.
    closed: bool,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

/// Extremo del lector. Al soltarlo, se manda lo que quede y el hilo de envío termina.
pub struct Batcher(Arc<Shared>);

impl Batcher {
    /// Añade salida. Devuelve `false` si la interfaz ya no escucha.
    pub fn push(&self, text: &str) -> bool {
        let mut state = self.0.state.lock().unwrap();
        while state.pending.len() >= MAX_PENDING && !state.closed {
            state = self.0.changed.wait(state).unwrap();
        }
        if state.closed {
            return false;
        }
        state.pending.push_str(text);
        self.0.changed.notify_all();
        true
    }
}

impl Drop for Batcher {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().ended = true;
        self.0.changed.notify_all();
    }
}

/// Arranca el hilo que llama a `send` con la salida agrupada (si devuelve `false`, para).
/// Duerme mientras no hay nada que mandar.
pub fn start(
    name: String,
    mut send: impl FnMut(String) -> bool + Send + 'static,
) -> std::io::Result<Batcher> {
    let shared = Arc::new(Shared::default());
    let batcher = Batcher(Arc::clone(&shared));
    std::thread::Builder::new().name(name).spawn(move || loop {
        let text = {
            let mut state = shared.state.lock().unwrap();
            while state.pending.is_empty() {
                if state.ended {
                    return;
                }
                state = shared.changed.wait(state).unwrap();
            }
            if state.pending.len() > SHORT && !state.ended {
                drop(state);
                std::thread::sleep(GATHER);
                state = shared.state.lock().unwrap();
            }
            std::mem::take(&mut state.pending)
        };
        shared.changed.notify_all(); // hay sitio otra vez
        if !send(text) {
            shared.state.lock().unwrap().closed = true;
            shared.changed.notify_all();
            return;
        }
        std::thread::sleep(GAP);
    })?;
    Ok(batcher)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const LIMIT: Duration = Duration::from_secs(5);

    #[test]
    fn junta_los_trozos_sin_perder_ni_desordenar() {
        let (tx, rx) = mpsc::channel();
        let b = start("test".into(), move |s| tx.send(s).is_ok()).unwrap();
        let mut expected = String::new();
        for i in 0..5000 {
            let s = format!("{i},");
            expected.push_str(&s);
            assert!(b.push(&s));
        }
        drop(b);
        let got: Vec<String> = rx.iter().collect();
        assert_eq!(got.concat(), expected);
        assert!(got.len() < 500, "{} mensajes para 5000 trozos", got.len());
    }

    #[test]
    fn lo_primero_sale_sin_esperar_a_mas() {
        let (tx, rx) = mpsc::channel();
        let b = start("test".into(), move |s| tx.send(s).is_ok()).unwrap();
        b.push("a");
        assert_eq!(rx.recv_timeout(LIMIT).unwrap(), "a");
    }

    #[test]
    fn si_la_interfaz_no_escucha_avisa_y_no_se_atasca() {
        let (tx, rx) = mpsc::channel::<()>();
        let b = start("test".into(), move |_| {
            let _ = tx.send(());
            false
        })
        .unwrap();
        b.push("a");
        rx.recv_timeout(LIMIT).unwrap();
        // Aunque se llene el hueco, el lector se entera de que ya no hay nadie.
        let big = "x".repeat(MAX_PENDING);
        assert!((0..3).any(|_| !b.push(&big)));
    }

    #[test]
    fn con_la_interfaz_lenta_el_lector_espera() {
        let (tx, rx) = mpsc::sync_channel(0); // cada envío espera a que se lea
        let b = start("test".into(), move |s: String| tx.send(s.len()).is_ok()).unwrap();
        let big = "x".repeat(MAX_PENDING);
        let reader = std::thread::spawn(move || (0..4).all(|_| b.push(&big)));
        std::thread::sleep(Duration::from_millis(100));
        assert!(!reader.is_finished(), "debería estar esperando");
        assert_eq!(rx.iter().sum::<usize>(), 4 * MAX_PENDING);
        assert!(reader.join().unwrap());
    }
}
