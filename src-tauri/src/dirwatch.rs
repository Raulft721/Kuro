//! Vigila la carpeta de la pestaña activa por eventos (`ReadDirectoryChangesW`, sin
//! sondeos) y avisa, agrupando los cambios seguidos, para recalcular cambios y fase.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use windows::core::HSTRING;
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadDirectoryChangesW, FILE_FLAG_BACKUP_SEMANTICS, FILE_LIST_DIRECTORY,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE,
    FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::IO::CancelIoEx;

/// Retardo para agrupar ráfagas de eventos (guardar, compilar, `git checkout`…).
const DEBOUNCE: Duration = Duration::from_millis(300);
/// Carpetas que cambian sin parar y no afectan a los números.
const IGNORED: [&str; 3] = [".git", "node_modules", "target"];

#[derive(Default)]
pub struct DirWatcher {
    // Generación actual y asa de la vigilancia en marcha (como número, para ser `Send`).
    inner: Mutex<Option<(PathBuf, isize)>>,
    generation: Arc<AtomicU64>,
}

impl DirWatcher {
    /// Pasa a vigilar `dir` (o deja de vigilar con `None`). Misma carpeta: no hace nada.
    pub fn set(&self, dir: Option<&Path>, on_change: impl Fn() + Send + 'static) {
        let mut cur = self.inner.lock().unwrap();
        if cur.as_ref().map(|c| c.0.as_path()) == dir {
            return;
        }
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some((_, h)) = cur.take() {
            // Despierta al hilo viejo, que cierra el asa y termina.
            unsafe {
                let _ = CancelIoEx(HANDLE(h as *mut _), None);
            }
        }
        let Some(dir) = dir else { return };
        let handle = unsafe {
            CreateFileW(
                &HSTRING::from(dir.as_os_str()),
                (FILE_LIST_DIRECTORY.0 | GENERIC_READ.0).into(),
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                None,
            )
        };
        let Ok(handle) = handle else { return };
        let raw = handle.0 as isize;
        *cur = Some((dir.to_path_buf(), raw));
        let current = self.generation.clone();
        std::thread::spawn(move || {
            let handle = HANDLE(raw as *mut _);
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let mut got = 0u32;
                let ok = unsafe {
                    ReadDirectoryChangesW(
                        handle,
                        buf.as_mut_ptr().cast(),
                        buf.len() as u32,
                        true,
                        FILE_NOTIFY_CHANGE_LAST_WRITE
                            | FILE_NOTIFY_CHANGE_FILE_NAME
                            | FILE_NOTIFY_CHANGE_SIZE,
                        Some(&mut got),
                        None,
                        None,
                    )
                };
                if ok.is_err() || current.load(Ordering::SeqCst) != gen {
                    break;
                }
                // `got == 0`: el búfer se desbordó, algo cambió seguro.
                if got == 0 || relevant(&buf[..got as usize]) {
                    std::thread::sleep(DEBOUNCE);
                    if current.load(Ordering::SeqCst) != gen {
                        break;
                    }
                    on_change();
                }
            }
            unsafe {
                let _ = CloseHandle(handle);
            }
        });
    }
}

/// ¿Algún evento del búfer es de un archivo que no está en carpetas ignoradas?
fn relevant(buf: &[u8]) -> bool {
    let mut offset = 0usize;
    loop {
        if offset + std::mem::size_of::<FILE_NOTIFY_INFORMATION>() > buf.len() {
            return false;
        }
        let info = unsafe { &*(buf.as_ptr().add(offset) as *const FILE_NOTIFY_INFORMATION) };
        let n = info.FileNameLength as usize / 2;
        let name = unsafe { std::slice::from_raw_parts(info.FileName.as_ptr(), n) };
        if !is_ignored(&String::from_utf16_lossy(name)) {
            return true;
        }
        if info.NextEntryOffset == 0 {
            return false;
        }
        offset += info.NextEntryOffset as usize;
    }
}

fn is_ignored(rel: &str) -> bool {
    rel.split('\\').any(|part| IGNORED.iter().any(|i| part.eq_ignore_ascii_case(i)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn ignora_carpetas_ruidosas() {
        assert!(is_ignored(".git\\index"));
        assert!(is_ignored("web\\node_modules\\x\\y.js"));
        assert!(is_ignored("src-tauri\\target\\release\\kuro.exe"));
        assert!(!is_ignored("src\\main.ts"));
        assert!(!is_ignored("PROGRESS.md"));
    }

    #[test]
    fn avisa_al_cambiar_un_archivo_y_para_al_cambiar_de_carpeta() {
        let d = std::env::temp_dir().join(format!("kuro-watch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let w = DirWatcher::default();
        let (tx, rx) = mpsc::channel();
        w.set(Some(&d), move || {
            let _ = tx.send(());
        });
        std::thread::sleep(Duration::from_millis(100));
        std::fs::write(d.join("a.txt"), "x").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        w.set(None, || {});
        std::thread::sleep(Duration::from_millis(100));
        while rx.try_recv().is_ok() {}
        std::fs::write(d.join("b.txt"), "y").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
