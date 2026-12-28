//! Avisos a la app abierta por una tubería con nombre local.
//!
//! - `kuro.exe --hook <evento>` (lo llama Claude Code) manda un [`Message::Hook`].
//! - Una segunda ejecución de `kuro.exe` manda [`Message::Activate`] y termina:
//!   así hay una sola instancia.
//!
//! Formato: un solo mensaje JSON por conexión; el cliente escribe y cierra.

pub mod pipe;

use std::io::{self, Read, Write};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Tamaño máximo de un mensaje (lo que mande Claude Code por la entrada estándar).
pub const MAX_MESSAGE: u64 = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Message {
    /// Evento de Claude Code en la pestaña `tab` (`KURO_TAB_ID`).
    Hook {
        tab: String,
        event: String,
        payload: serde_json::Value,
    },
    /// Otra ejecución de `kuro.exe`: traer la ventana delante.
    Activate,
}

impl Message {
    pub fn encode(&self) -> Vec<u8> {
        serde_json::to_vec(self).expect("un Message siempre se puede serializar")
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        serde_json::from_slice(bytes).map_err(|e| e.to_string())
    }
}

/// Nombre de la tubería: una por usuario, y otra distinta en desarrollo para
/// que `npm run tauri dev` no choque con un Kuro instalado.
pub fn pipe_name() -> String {
    let user: String = std::env::var("USERNAME")
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let dev = if cfg!(debug_assertions) { "-dev" } else { "" };
    format!(r"\\.\pipe\kuro{dev}-{user}")
}

/// Construye el mensaje del hook. Sin `KURO_TAB_ID` (fuera de Kuro) devuelve `None`
/// y no lee la entrada. Si lo leído no es JSON, se manda como texto.
pub fn hook_message(
    event: &str,
    tab_id: Option<String>,
    mut stdin: impl Read,
) -> io::Result<Option<Message>> {
    let Some(tab) = tab_id.filter(|t| !t.trim().is_empty()) else {
        return Ok(None);
    };
    let mut raw = Vec::new();
    stdin.by_ref().take(MAX_MESSAGE).read_to_end(&mut raw)?;
    // Lo que pase del máximo se lee y se tira: si no, a Claude Code se le rompe la tubería.
    io::copy(&mut stdin, &mut io::sink())?;
    let payload = serde_json::from_slice(&raw)
        .unwrap_or_else(|_| serde_json::Value::String(String::from_utf8_lossy(&raw).into()));
    let payload = if event.starts_with("PostToolUse") { only_session(&payload) } else { payload };
    Ok(Some(Message::Hook {
        tab,
        event: event.to_string(),
        payload,
    }))
}

/// Los avisos de herramientas llegan con todo su resultado (archivos enteros, salidas largas):
/// a la app solo le hace falta de qué conversación son.
fn only_session(payload: &serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "session_id": payload.get("session_id") })
}

/// Manda un mensaje a la app abierta. Error `NotFound` si no hay ninguna abierta.
pub fn send(msg: &Message) -> io::Result<()> {
    send_to(&pipe_name(), msg)
}

pub fn send_to(name: &str, msg: &Message) -> io::Result<()> {
    // ERROR_PIPE_BUSY: el servidor está creando la siguiente instancia; dura muy poco.
    const PIPE_BUSY: i32 = 231;
    let mut tries = 0;
    let mut file = loop {
        match std::fs::OpenOptions::new().write(true).open(name) {
            Ok(f) => break f,
            Err(e) if e.raw_os_error() == Some(PIPE_BUSY) && tries < 20 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => return Err(e),
        }
    };
    file.write_all(&msg.encode())?;
    file.flush()
}

/// Punto de entrada de `kuro.exe --hook <evento>`. Siempre sale con 0: un fallo
/// aquí no debe molestar a Claude Code.
pub fn run_cli(event: Option<&str>) -> i32 {
    let tab = std::env::var("KURO_TAB_ID").ok();
    let event = event.unwrap_or("");
    if let Ok(Some(msg)) = hook_message(event, tab, io::stdin().lock()) {
        let _ = send(&msg);
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn el_mensaje_va_y_vuelve() {
        let msgs = [
            Message::Hook {
                tab: "3".into(),
                event: "Stop".into(),
                payload: json!({"session_id": "abc", "n": [1, 2]}),
            },
            Message::Activate,
        ];
        for m in msgs {
            assert_eq!(Message::decode(&m.encode()).unwrap(), m);
        }
    }

    #[test]
    fn de_una_herramienta_solo_va_la_conversacion() {
        let raw = r#"{"session_id":"abc","tool_response":{"stdout":"muy largo"}}"#;
        let msg = hook_message("PostToolUse", Some("1".into()), raw.as_bytes()).unwrap().unwrap();
        let Message::Hook { payload, .. } = msg else { panic!() };
        assert_eq!(payload, json!({"session_id": "abc"}));
    }

    #[test]
    fn lee_la_entrada_hasta_el_final_aunque_sea_enorme() {
        let raw = vec![b'x'; MAX_MESSAGE as usize + 100_000];
        let mut rest = raw.as_slice();
        assert!(hook_message("PostToolUse", Some("1".into()), &mut rest).unwrap().is_some());
        assert!(rest.is_empty());
    }

    #[test]
    fn formato_del_mensaje() {
        assert_eq!(Message::Activate.encode(), br#"{"type":"activate"}"#);
        let raw = br#"{"type":"hook","tab":"1","event":"Stop","payload":{}}"#;
        assert_eq!(
            Message::decode(raw).unwrap(),
            Message::Hook {
                tab: "1".into(),
                event: "Stop".into(),
                payload: json!({})
            }
        );
        assert!(Message::decode(b"basura").is_err());
    }

    #[test]
    fn sin_kuro_tab_id_no_hace_nada() {
        /// Una entrada que falla si se lee: sin pestaña no debe leerse.
        struct Explota;
        impl Read for Explota {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                panic!("no debería leer la entrada")
            }
        }
        assert_eq!(hook_message("Stop", None, Explota).unwrap(), None);
        assert_eq!(hook_message("Stop", Some(" ".into()), Explota).unwrap(), None);
    }

    #[test]
    fn con_pestana_lee_el_json_o_el_texto() {
        let m = hook_message("Stop", Some("2".into()), &br#"{"a":1}"#[..]).unwrap();
        assert_eq!(
            m,
            Some(Message::Hook {
                tab: "2".into(),
                event: "Stop".into(),
                payload: json!({"a": 1})
            })
        );
        let m = hook_message("Stop", Some("2".into()), &b"hola"[..]).unwrap();
        assert!(matches!(m, Some(Message::Hook { payload, .. }) if payload == json!("hola")));
    }

    #[test]
    fn nombre_de_la_tuberia() {
        let n = pipe_name();
        assert!(n.starts_with(r"\\.\pipe\kuro"), "{n}");
        assert!(!n.contains(' '));
    }
}
