//! Posición y tamaño de la ventana (`window.json` en `%APPDATA%\Kuro\`): se guardan al cerrar
//! (y con la sesión, por si Windows se apaga) y se recuperan antes de enseñar la ventana.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowPlacement, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
};

/// Medidas en píxeles reales. Con la ventana maximizada, las que tendría al restaurarla.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// Rectángulo de una pantalla (x, y, ancho, alto).
type Screen = (i32, i32, u32, u32);

/// Mínimo de la barra de arriba que tiene que quedar a la vista para poder coger la ventana.
const GRIP_X: i32 = 100;
const GRIP_Y: i32 = 30;

impl WindowState {
    /// ¿Se podría coger la ventana con el ratón en alguna de esas pantallas? No, por ejemplo,
    /// si estaba en un monitor que ya no está conectado.
    fn reachable(&self, screens: &[Screen]) -> bool {
        screens.iter().any(|&(sx, sy, sw, sh)| {
            let left = self.x.max(sx);
            let right = (self.x + self.width as i32).min(sx + sw as i32);
            right - left >= GRIP_X && self.y >= sy - GRIP_Y && self.y + GRIP_Y <= sy + sh as i32
        })
    }
}

/// Lee lo guardado; un archivo que falta, está roto o tiene medidas absurdas no cuenta.
pub fn load(path: &Path) -> Option<WindowState> {
    let s: WindowState = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    ((200..=20_000).contains(&s.width) && (150..=20_000).contains(&s.height)).then_some(s)
}

pub fn save(path: &Path, state: &WindowState) {
    if load(path).as_ref() == Some(state) {
        return;
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    // Si falla, la próxima vez se abre donde estaba antes: no merece un aviso.
    if let Ok(text) = serde_json::to_string_pretty(state) {
        let _ = std::fs::write(path, text);
    }
}

/// Cómo está ahora la ventana.
pub fn current(window: &WebviewWindow) -> Option<WindowState> {
    let hwnd = HWND(window.hwnd().ok()?.0 as _);
    let mut p = WINDOWPLACEMENT {
        length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe { GetWindowPlacement(hwnd, &mut p) }.ok()?;
    let minimized = p.showCmd == SW_SHOWMINIMIZED.0 as u32;
    let maximized = p.showCmd == SW_SHOWMAXIMIZED.0 as u32
        || (minimized && p.flags.contains(WPF_RESTORETOMAXIMIZED));
    if !maximized && !minimized {
        // Lo que se ve, también si está acoplada a media pantalla (Windows no lo da abajo).
        let (pos, size) = (window.outer_position().ok()?, window.outer_size().ok()?);
        return Some(WindowState { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized });
    }
    let r = p.rcNormalPosition;
    Some(WindowState {
        x: r.left,
        y: r.top,
        width: (r.right - r.left).max(0) as u32,
        height: (r.bottom - r.top).max(0) as u32,
        maximized,
    })
}

/// Coloca la ventana (todavía escondida) como estaba.
pub fn restore(window: &WebviewWindow, state: &WindowState) {
    let screens: Vec<Screen> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect();
    if state.reachable(&screens) {
        let _ = window.set_position(PhysicalPosition::new(state.x, state.y));
    }
    // El tamaño que se pone es el interior: se compensa el borde, si lo hay.
    let border = match (window.outer_size(), window.inner_size()) {
        (Ok(o), Ok(i)) => (o.width.saturating_sub(i.width), o.height.saturating_sub(i.height)),
        _ => (0, 0),
    };
    let _ = window.set_size(PhysicalSize::new(
        state.width.saturating_sub(border.0),
        state.height.saturating_sub(border.1),
    ));
    if state.maximized {
        let _ = window.maximize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FHD: Screen = (0, 0, 1920, 1080);

    fn at(x: i32, y: i32) -> WindowState {
        WindowState { x, y, width: 1000, height: 640, maximized: false }
    }

    #[test]
    fn se_guarda_y_se_lee() {
        let p = std::env::temp_dir().join(format!("kuro-ventana-{}.json", std::process::id()));
        let s = WindowState { maximized: true, ..at(-300, 40) };
        save(&p, &s);
        assert_eq!(load(&p), Some(s));
        std::fs::write(&p, "roto").unwrap();
        assert_eq!(load(&p), None);
        std::fs::write(&p, r#"{"x":0,"y":0,"width":3,"height":2,"maximized":false}"#).unwrap();
        assert_eq!(load(&p), None);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn solo_vale_si_se_puede_coger_con_el_raton() {
        assert!(at(100, 100).reachable(&[FHD]));
        assert!(at(-800, 0).reachable(&[FHD])); // asoma por la izquierda
        assert!(!at(-950, 0).reachable(&[FHD]));
        assert!(!at(2000, 100).reachable(&[FHD])); // monitor desconectado
        assert!(at(2000, 100).reachable(&[FHD, (1920, 0, 1920, 1080)]));
        assert!(!at(100, 1070).reachable(&[FHD])); // solo asoma el borde de arriba
        assert!(!at(0, 0).reachable(&[]));
    }
}
