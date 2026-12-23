//! Vigila los archivos abiertos en pestañas de `ver`, por eventos (`ReadDirectoryChangesW`
//! sobre la carpeta del archivo, sin sondeos). Un hilo por archivo, bloqueado sin gastar CPU.
//! Aguanta el guardado "atómico" (borrar y crear, o escribir un temporal y renombrarlo):
//! se vigila la carpeta, no el archivo, y se avisa cuando algo toca ese nombre.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use windows::core::HSTRING;
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadDirectoryChangesW, FILE_FLAG_BACKUP_SEMANTICS, FILE_LIST_DIRECTORY,
    FILE_NOTIFY_CHANGE_CREATION, FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE,
    FILE_NOTIFY_CHANGE_SIZE, FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::IO::CancelIoEx;

/// Retardo para agrupar ráfagas (un guardado suele dar varios eventos seguidos).
const DEBOUNCE: Duration = Duration::from_millis(150);

struct Watch {
    // Asa de la carpeta, como número para ser `Send`.
    handle: isize,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct FileWatcher {
    watches: Mutex<HashMap<String, Watch>>,
}

impl FileWatcher {
    /// Empieza a vigilar `file`; `on_change` se llama (agrupado) cuando algo toca ese nombre.
    /// Si ya se vigilaba, no hace nada.
    pub fn watch(&self, file: &Path, on_change: impl Fn() + Send + 'static) {
        let key = key_of(file);
        let mut map = self.watches.lock().unwrap();
        if map.contains_key(&key) {
            return;
        }
        let (Some(dir), Some(name)) = (file.parent(), file.file_name()) else { return };
        let name = name.to_string_lossy().to_lowercase();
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
        let stop = Arc::new(AtomicBool::new(false));
        map.insert(key, Watch { handle: raw, stop: stop.clone() });
        std::thread::spawn(move || {
            let handle = HANDLE(raw as *mut _);
            let mut buf = vec![0u8; 16 * 1024];
            loop {
                // Si `unwatch` llegó mientras no había lectura pendiente, `CancelIoEx` no
                // despertó nada: se mira antes de bloquearse de nuevo.
                if stop.load(Ordering::SeqCst) {
                    break;
                }
                let mut got = 0u32;
                let ok = unsafe {
                    ReadDirectoryChangesW(
                        handle,
                        buf.as_mut_ptr().cast(),
                        buf.len() as u32,
                        false,
                        FILE_NOTIFY_CHANGE_LAST_WRITE
                            | FILE_NOTIFY_CHANGE_FILE_NAME
                            | FILE_NOTIFY_CHANGE_CREATION
                            | FILE_NOTIFY_CHANGE_SIZE,
                        Some(&mut got),
                        None,
                        None,
                    )
                };
                if ok.is_err() || stop.load(Ordering::SeqCst) {
                    break;
                }
                // `got == 0`: el búfer se desbordó, algo cambió seguro.
                if got == 0 || touches(&buf[..got as usize], &name) {
                    std::thread::sleep(DEBOUNCE);
                    if stop.load(Ordering::SeqCst) {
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

    /// Deja de vigilar `file` (al cerrar su pestaña).
    pub fn unwatch(&self, file: &Path) {
        if let Some(w) = self.watches.lock().unwrap().remove(&key_of(file)) {
            w.stop.store(true, Ordering::SeqCst);
            // Despierta al hilo, que cierra el asa y termina.
            unsafe {
                let _ = CancelIoEx(HANDLE(w.handle as *mut _), None);
            }
        }
    }

    #[cfg(test)]
    fn count(&self) -> usize {
        self.watches.lock().unwrap().len()
    }
}

fn key_of(p: &Path) -> String {
    PathBuf::from(p).to_string_lossy().to_lowercase()
}

/// ¿Algún evento del búfer es del archivo `name` (en minúsculas)?
fn touches(buf: &[u8], name: &str) -> bool {
    let mut offset = 0usize;
    loop {
        if offset + std::mem::size_of::<FILE_NOTIFY_INFORMATION>() > buf.len() {
            return false;
        }
        let info = unsafe { &*(buf.as_ptr().add(offset) as *const FILE_NOTIFY_INFORMATION) };
        let n = info.FileNameLength as usize / 2;
        let raw = unsafe { std::slice::from_raw_parts(info.FileName.as_ptr(), n) };
        if String::from_utf16_lossy(raw).to_lowercase() == name {
            return true;
        }
        if info.NextEntryOffset == 0 {
            return false;
        }
        offset += info.NextEntryOffset as usize;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kuro-fw-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn avisa_al_cambiar_solo_su_archivo() {
        let d = tmp("a");
        let f = d.join("a.md");
        std::fs::write(&f, "1").unwrap();
        let w = FileWatcher::default();
        let (tx, rx) = mpsc::channel();
        w.watch(&f, move || {
            let _ = tx.send(());
        });
        std::thread::sleep(Duration::from_millis(100));
        std::fs::write(d.join("otro.md"), "x").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(600)).is_err());
        std::fs::write(&f, "2").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        w.unwatch(&f);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn aguanta_el_guardado_atomico() {
        let d = tmp("b");
        let f = d.join("b.md");
        std::fs::write(&f, "1").unwrap();
        let w = FileWatcher::default();
        let (tx, rx) = mpsc::channel();
        w.watch(&f, move || {
            let _ = tx.send(());
        });
        std::thread::sleep(Duration::from_millis(100));
        // Temporal + renombrar encima, y luego borrar y crear de nuevo.
        std::fs::write(d.join("b.md.tmp"), "2").unwrap();
        std::fs::rename(d.join("b.md.tmp"), &f).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        while rx.try_recv().is_ok() {}
        std::fs::remove_file(&f).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        while rx.try_recv().is_ok() {}
        std::fs::write(&f, "3").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        w.unwatch(&f);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn deja_de_avisar_al_quitar_la_vigilancia() {
        let d = tmp("c");
        let f = d.join("c.md");
        std::fs::write(&f, "1").unwrap();
        let w = FileWatcher::default();
        let (tx, rx) = mpsc::channel();
        w.watch(&f, move || {
            let _ = tx.send(());
        });
        assert_eq!(w.count(), 1);
        std::thread::sleep(Duration::from_millis(100));
        w.unwatch(&f);
        assert_eq!(w.count(), 0);
        std::thread::sleep(Duration::from_millis(100));
        std::fs::write(&f, "2").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
