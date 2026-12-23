//! Notificaciones nativas de Windows (toasts) con el sonido normal y aviso del clic.
//!
//! El plugin de notificaciones de Tauri no avisa del clic en escritorio, así que se
//! usa la API de WinRT con el crate `windows` (que ya viene con Tauri).

use std::sync::Mutex;

use windows::core::{Interface, HSTRING};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{
    ToastActivatedEventArgs, ToastNotification, ToastNotificationManager,
};

use crate::install;

/// AUMID de PowerShell, que siempre existe. Windows solo enseña las notificaciones de un
/// AUMID registrado, y el de Kuro lo registra el instalador.
const POWERSHELL_ID: &str =
    r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe";

/// Con qué identificador salen: instalado, con el nombre y el icono de Kuro.
fn app_id() -> &'static str {
    if install::is_installed() {
        install::APP_ID
    } else {
        POWERSHELL_ID
    }
}

/// Se guardan las últimas notificaciones: el aviso del clic va ligado al objeto.
static RECENT: Mutex<Vec<ToastNotification>> = Mutex::new(Vec::new());
const KEEP: usize = 20;

/// Escapa texto para meterlo en el XML de la notificación.
pub fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

/// XML de la notificación. `id` vuelve en el clic (atributo `launch`).
/// Sin `<audio>`, Windows usa su sonido normal.
pub fn toast_xml(id: &str, title: &str, body: &str) -> String {
    format!(
        r#"<toast launch="{}"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#,
        escape_xml(id),
        escape_xml(title),
        escape_xml(body)
    )
}

/// Enseña una notificación. Al pulsarla se llama a `on_click` con su `id`.
pub fn show(
    id: &str,
    title: &str,
    body: &str,
    on_click: impl Fn(String) + Send + 'static,
) -> windows::core::Result<()> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(toast_xml(id, title, body)))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;

    toast.Activated(&TypedEventHandler::new(
        move |_, args: windows::core::Ref<windows::core::IInspectable>| {
            let launch = args
                .as_ref()
                .and_then(|a| a.cast::<ToastActivatedEventArgs>().ok())
                .and_then(|a| a.Arguments().ok())
                .map(|h| h.to_string())
                .unwrap_or_default();
            on_click(launch);
            Ok(())
        },
    ))?;

    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id()))?
        .Show(&toast)?;

    let mut recent = RECENT.lock().unwrap();
    if recent.len() >= KEEP {
        recent.remove(0);
    }
    recent.push(toast);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_xml_va_escapado() {
        let x = toast_xml("tab-3", "Claude ha terminado", "juego <3> & \"más\"");
        assert!(x.contains(r#"launch="tab-3""#));
        assert!(x.contains("juego &lt;3&gt; &amp; &quot;más&quot;"));
        assert!(!x.contains("<audio"));
    }

    #[test]
    fn el_xml_se_puede_cargar() {
        let xml = XmlDocument::new().unwrap();
        xml.LoadXml(&HSTRING::from(toast_xml("a&b", "t", "c"))).unwrap();
    }
}
