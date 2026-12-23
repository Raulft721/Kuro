//! Enlaces de la terminal: qué rutas existen y abrir URLs en el navegador.

use std::path::Path;

/// Cuáles de las rutas son archivos. Las de red no se miran: preguntar por ellas saldría
/// a la red solo por pasar el ratón.
pub fn files_exist(paths: &[String]) -> Vec<bool> {
    paths
        .iter()
        .map(|p| !p.starts_with(r"\\") && !p.starts_with("//") && Path::new(p).is_file())
        .collect()
}

/// Solo se abren URLs web: lo que se le pase a Windows acaba ejecutándose.
pub fn is_web_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://"))
        && !url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"')
}

/// Abre la URL con el navegador por defecto. Si existe `KURO_OPEN_URL_FILE` (lo ponen las
/// pruebas), se apunta ahí en vez de abrirla.
pub fn open_url(url: &str) -> Result<(), String> {
    if !is_web_url(url) {
        return Err(format!("No es una URL web: {url}"));
    }
    if let Some(file) = std::env::var_os("KURO_OPEN_URL_FILE") {
        return std::fs::write(file, url).map_err(|e| e.to_string());
    }
    use windows::core::{w, HSTRING};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let result = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL) };
    // Por herencia de Win16, un valor de 32 o menos es un error.
    if result.0 as usize > 32 {
        Ok(())
    } else {
        Err("Windows no pudo abrir la URL".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_archivos_que_existen() {
        let d = std::env::temp_dir().join(format!("kuro-links-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.txt"), "").unwrap();
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let paths = [s(&d.join("a.txt")), s(&d), s(&d.join("no.txt")), r"\\equipo\x\a.txt".into()];
        assert_eq!(files_exist(&paths), [true, false, false, false]);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn solo_urls_web() {
        assert!(is_web_url("http://localhost:5173/"));
        assert!(is_web_url("HTTPS://example.com/a?b=1&c=2"));
        assert!(!is_web_url("file:///C:/x.exe"));
        assert!(!is_web_url(r"C:\Windows\notepad.exe"));
        assert!(!is_web_url("http://a.com/ x"));
        assert!(!is_web_url("http://a.com/\"x"));
    }
}
