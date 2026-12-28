//! Atajos de Kuro con el foco dentro de un PDF.
//!
//! El visor de PDF de WebView2 es un marco aparte: lo que se teclea ahí no llega a la página.
//! WebView2 sí avisa a la app de las teclas con `Ctrl` y de las de función; las que son atajos de
//! Kuro (o recargarían la página) se le quitan al visor y se mandan a la interfaz. El resto
//! (buscar, imprimir, copiar, zoom) sigue siendo del visor.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use tauri::{Emitter, State, WebviewWindow};
use webview2_com::AcceleratorKeyPressedEventHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_PHYSICAL_KEY_STATUS,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};

#[derive(Default)]
pub struct PdfKeys {
    /// El foco está dentro de un PDF.
    focused: Arc<AtomicBool>,
    /// Ya se escuchan las teclas (se hace al entrar en el primer PDF).
    listening: AtomicBool,
}

impl PdfKeys {
    /// La página se ha recargado: ya no hay PDF ni quien atienda sus teclas.
    pub fn reset(&self) {
        self.focused.store(false, Ordering::Relaxed);
    }
}

/// La tecla, con los campos de un `KeyboardEvent`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Key {
    code: String,
    key: String,
    ctrl_key: bool,
    shift_key: bool,
    repeat: bool,
}

/// `code` y `key` de la tecla si es de Kuro, o `None` si se le deja al visor.
fn kuro_key(vk: u32, ctrl: bool, shift: bool, alt: bool) -> Option<(String, String)> {
    const TAB: u32 = 0x09;
    const F5: u32 = 0x74;
    const BROWSER_REFRESH: u32 = 0xA8;
    if alt {
        return None;
    }
    let same = |s: &str| Some((s.to_string(), s.to_string()));
    match vk {
        F5 => same("F5"),
        BROWSER_REFRESH => same("BrowserRefresh"),
        _ if !ctrl => None,
        TAB => same("Tab"),
        _ => match char::from_u32(vk)? {
            c @ '1'..='9' if !shift => Some((format!("Digit{c}"), c.to_string())),
            // `R` solo se corta (recargaría la página). `Ctrl+P` y `Ctrl+G` son del visor.
            c @ ('T' | 'R') => Some((format!("Key{c}"), c.to_string())),
            c @ 'W' if !shift => Some((format!("Key{c}"), c.to_string())),
            c @ ('G' | 'P') if shift => Some((format!("Key{c}"), c.to_string())),
            _ => None,
        },
    }
}

/// La interfaz avisa de que el foco entra en un PDF o sale de él.
#[tauri::command]
pub fn pdf_focus(window: WebviewWindow, state: State<'_, PdfKeys>, focused: bool) -> Result<(), String> {
    state.focused.store(focused, Ordering::Relaxed);
    if !focused || state.listening.swap(true, Ordering::Relaxed) {
        return Ok(());
    }
    let inside = state.focused.clone();
    let target = window.clone();
    window
        .with_webview(move |view| {
            let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args.filter(|_| inside.load(Ordering::Relaxed)) else { return Ok(()) };
                let down = |k: i32| unsafe { GetKeyState(k) } < 0;
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                let mut vk = 0u32;
                let mut physical = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                unsafe {
                    args.KeyEventKind(&mut kind)?;
                    args.VirtualKey(&mut vk)?;
                    args.PhysicalKeyStatus(&mut physical)?;
                }
                if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    return Ok(());
                }
                let (ctrl, shift) = (down(VK_CONTROL.0 as i32), down(VK_SHIFT.0 as i32));
                if let Some((code, key)) = kuro_key(vk, ctrl, shift, down(VK_MENU.0 as i32)) {
                    unsafe { args.SetHandled(true)? };
                    let repeat = physical.WasKeyDown.as_bool();
                    let _ = target.emit("kuro-pdf-key", Key { code, key, ctrl_key: ctrl, shift_key: shift, repeat });
                }
                Ok(())
            }));
            let mut token = 0;
            if let Err(e) = unsafe { view.controller().add_AcceleratorKeyPressed(&handler, &mut token) } {
                eprintln!("[kuro] teclas del PDF: {e}");
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(vk: char, ctrl: bool, shift: bool) -> Option<String> {
        kuro_key(vk as u32, ctrl, shift, false).map(|(c, _)| c)
    }

    #[test]
    fn coge_los_atajos_de_kuro() {
        assert_eq!(code('T', true, false).as_deref(), Some("KeyT"));
        assert_eq!(code('T', true, true).as_deref(), Some("KeyT"));
        assert_eq!(code('W', true, false).as_deref(), Some("KeyW"));
        assert_eq!(code('3', true, false).as_deref(), Some("Digit3"));
        assert_eq!(code('P', true, true).as_deref(), Some("KeyP"));
        assert_eq!(code('\t', true, true).as_deref(), Some("Tab"));
        assert_eq!(kuro_key(0x74, false, false, false).unwrap().0, "F5");
    }

    #[test]
    fn deja_al_visor_lo_suyo() {
        // Buscar, imprimir, copiar y todo lo que no lleva `Ctrl`.
        for c in ['F', 'P', 'C', 'A', 'G', '0'] {
            assert_eq!(code(c, true, false), None, "Ctrl+{c}");
        }
        assert_eq!(code('T', false, false), None);
        assert_eq!(kuro_key('T' as u32, true, false, true), None); // AltGr
    }
}
