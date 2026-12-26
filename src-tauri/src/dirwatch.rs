//! Vigila la carpeta de la pestaña activa por eventos (`ReadDirectoryChangesW`, sin
//! sondeos) y avisa, agrupando los cambios seguidos, para recalcular cambios y fase.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows::core::HSTRING;
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE, WAIT_TIMEOUT};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadDirectoryChangesW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED, FILE_LIST_DIRECTORY,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE,
    FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, GetOverlappedResultEx, OVERLAPPED};

/// Lo que se espera tras el primer evento: guardar un archivo son varios seguidos.
const SETTLE: Duration = Duration::from_millis(30);
/// Entre un aviso y el siguiente, para agrupar ráfagas (compilar, copiar muchos archivos…).
/// También es la espera del primero si hay un git trabajando: reaccionar a media operación
/// lanzaría nuestro `git diff`, que bloquea el índice un momento y podría hacerla fallar.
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
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
                None,
            )
        };
        let Ok(handle) = handle else { return };
        let raw = handle.0 as isize;
        *cur = Some((dir.to_path_buf(), raw));
        let current = self.generation.clone();
        let index_lock = dir.ancestors().map(|d| d.join(".git")).find(|g| g.exists()).map(|g| g.join("index.lock"));
        std::thread::spawn(move || {
            let mut events = Events::new(HANDLE(raw as *mut _));
            let alive = || current.load(Ordering::SeqCst) == gen;
            let mut git_seen: Option<Instant> = None;
            // Termina al cambiar de carpeta (se cancela la lectura) o si la carpeta desaparece.
            while let Ok(Some(batch)) = events.next(None, &alive) {
                if batch.git {
                    git_seen = Some(Instant::now());
                }
                if !batch.relevant {
                    continue;
                }
                // Recoge los que vienen pegados a este, para que no den otro aviso.
                let first = Instant::now();
                let mut wait = SETTLE;
                loop {
                    let git_busy = git_seen.is_some_and(|t| t.elapsed() < DEBOUNCE)
                        || index_lock.as_ref().is_some_and(|l| l.exists());
                    if git_busy {
                        wait = DEBOUNCE;
                    }
                    let Some(left) = wait.checked_sub(first.elapsed()) else { break };
                    match events.next(Some(left), &alive) {
                        Ok(Some(b)) if b.git => git_seen = Some(Instant::now()),
                        Ok(_) => {}
                        Err(_) => return,
                    }
                }
                if !alive() {
                    return;
                }
                on_change();
                // Lo que pase mientras tanto lo guarda Windows y dará un solo aviso más.
                std::thread::sleep(DEBOUNCE);
            }
        });
    }
}

/// Lo que dice un búfer de eventos.
struct Batch {
    /// Algún archivo que no está en carpetas ignoradas.
    relevant: bool,
    /// Algo de `.git`: hay un git trabajando.
    git: bool,
}

/// Lectura de eventos con tiempo límite. Es la dueña del asa de la carpeta.
struct Events {
    handle: HANDLE,
    // En el montón y sin moverse: Windows escribe en ellos mientras hay una lectura en marcha.
    buf: Vec<u8>,
    overlapped: Box<OVERLAPPED>,
    pending: bool,
}

impl Events {
    fn new(handle: HANDLE) -> Self {
        Events { handle, buf: vec![0u8; 64 * 1024], overlapped: Box::default(), pending: false }
    }

    /// Espera eventos hasta `timeout` (`None`: sin límite). `Ok(None)`: no ha habido.
    fn next(&mut self, timeout: Option<Duration>, alive: &impl Fn() -> bool) -> windows::core::Result<Option<Batch>> {
        if !self.pending {
            *self.overlapped = OVERLAPPED::default();
            unsafe {
                ReadDirectoryChangesW(
                    self.handle,
                    self.buf.as_mut_ptr().cast(),
                    self.buf.len() as u32,
                    true,
                    FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_SIZE,
                    None,
                    Some(&mut *self.overlapped),
                    None,
                )?;
            }
            self.pending = true;
        }
        // Con la lectura ya en marcha: si se cambia de carpeta después de esto, la cancelan.
        if !alive() {
            return Err(windows::core::Error::empty());
        }
        let mut got = 0u32;
        let ms = timeout.map_or(u32::MAX, |t| t.as_millis() as u32 + 1);
        match unsafe { GetOverlappedResultEx(self.handle, &*self.overlapped, &mut got, ms, false) } {
            Ok(()) => {
                self.pending = false;
                // `got == 0`: el búfer se desbordó, algo cambió seguro.
                Ok(Some(if got == 0 { Batch { relevant: true, git: false } } else { read_batch(&self.buf[..got as usize]) }))
            }
            Err(e) if e.code() == windows::core::HRESULT::from_win32(WAIT_TIMEOUT.0) => Ok(None),
            Err(e) => {
                self.pending = false;
                Err(e)
            }
        }
    }
}

impl Drop for Events {
    fn drop(&mut self) {
        unsafe {
            if self.pending {
                // Hasta que no acabe de cancelarse no se puede soltar el búfer.
                let _ = CancelIoEx(self.handle, Some(&*self.overlapped));
                let _ = GetOverlappedResult(self.handle, &*self.overlapped, &mut 0, true);
            }
            let _ = CloseHandle(self.handle);
        }
    }
}

/// Recorre los eventos de un búfer lleno por Windows.
fn read_batch(buf: &[u8]) -> Batch {
    let mut batch = Batch { relevant: false, git: false };
    let mut offset = 0usize;
    loop {
        if offset + std::mem::size_of::<FILE_NOTIFY_INFORMATION>() > buf.len() {
            return batch;
        }
        let info = unsafe { &*(buf.as_ptr().add(offset) as *const FILE_NOTIFY_INFORMATION) };
        let n = info.FileNameLength as usize / 2;
        let name = unsafe { std::slice::from_raw_parts(info.FileName.as_ptr(), n) };
        let name = String::from_utf16_lossy(name);
        batch.relevant |= !is_ignored(&name);
        batch.git |= name.split('\\').any(|part| part.eq_ignore_ascii_case(".git"));
        if info.NextEntryOffset == 0 {
            return batch;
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

    /// Vigila `d` y apunta cuándo llega cada aviso.
    fn watch(w: &DirWatcher, d: &Path) -> mpsc::Receiver<Instant> {
        let (tx, rx) = mpsc::channel();
        w.set(Some(d), move || {
            let _ = tx.send(Instant::now());
        });
        std::thread::sleep(Duration::from_millis(100));
        rx
    }

    #[test]
    fn avisa_pronto_y_agrupa_las_rafagas() {
        let d = std::env::temp_dir().join(format!("kuro-watch-rafaga-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(".git")).unwrap();
        let w = DirWatcher::default();
        let rx = watch(&w, &d);
        // Un archivo guardado: un solo aviso.
        std::fs::write(d.join("a.txt"), "x").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
        // Un segundo escribiendo sin parar: como mucho uno cada 300 ms, y el último, tras el final.
        let t0 = Instant::now();
        let mut end = t0;
        while t0.elapsed() < Duration::from_secs(1) {
            std::fs::write(d.join("b.txt"), format!("{:?}", t0.elapsed())).unwrap();
            end = Instant::now();
            std::thread::sleep(Duration::from_millis(5));
        }
        let mut seen = Vec::new();
        while let Ok(t) = rx.recv_timeout(Duration::from_millis(1000)) {
            seen.push(t);
        }
        assert!((2..=5).contains(&seen.len()), "{}", seen.len());
        assert!(*seen.last().unwrap() >= end);
        // Con git trabajando se espera más, para no pillarlo a medias.
        std::fs::write(d.join(".git").join("index.lock"), "").unwrap();
        let t0 = Instant::now();
        std::fs::write(d.join("a.txt"), "yy").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).unwrap() - t0 >= DEBOUNCE);
        // Lo de dentro de `.git` no avisa por sí solo.
        std::thread::sleep(Duration::from_millis(400));
        while rx.try_recv().is_ok() {}
        std::fs::write(d.join(".git").join("index"), "z").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
        w.set(None, || {});
        let _ = std::fs::remove_dir_all(&d);
    }
}
