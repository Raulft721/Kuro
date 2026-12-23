//! Vigila la carpeta de datos por eventos (`ReadDirectoryChangesW`), sin sondeos.
//! Avisa cuando cambia `config.json`.

use std::path::Path;
use std::time::Duration;

use windows::core::HSTRING;
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadDirectoryChangesW, FILE_FLAG_BACKUP_SEMANTICS, FILE_LIST_DIRECTORY,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_INFORMATION,
    FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};

/// Lanza un hilo que llama a `on_change` cuando se guarda `config.json` en `dir`.
/// Los eventos seguidos se agrupan (los editores guardan en varios pasos).
pub fn spawn(dir: &Path, on_change: impl Fn() + Send + 'static) {
    let dir = dir.to_path_buf();
    let _ = std::fs::create_dir_all(&dir);
    std::thread::spawn(move || {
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
        let mut buf = vec![0u8; 8192];
        loop {
            let mut got = 0u32;
            let ok = unsafe {
                ReadDirectoryChangesW(
                    handle,
                    buf.as_mut_ptr().cast(),
                    buf.len() as u32,
                    false,
                    FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_FILE_NAME,
                    Some(&mut got),
                    None,
                    None,
                )
            };
            if ok.is_err() {
                break;
            }
            if got > 0 && touches_config(&buf[..got as usize]) {
                // Margen para que el editor termine de escribir.
                std::thread::sleep(Duration::from_millis(150));
                on_change();
            }
        }
        unsafe {
            let _ = CloseHandle(handle);
        }
    });
}

/// ¿Alguno de los eventos del búfer es de `config.json`?
fn touches_config(buf: &[u8]) -> bool {
    let mut offset = 0usize;
    loop {
        if offset + std::mem::size_of::<FILE_NOTIFY_INFORMATION>() > buf.len() {
            return false;
        }
        let info = unsafe { &*(buf.as_ptr().add(offset) as *const FILE_NOTIFY_INFORMATION) };
        let n = info.FileNameLength as usize / 2;
        let name = unsafe { std::slice::from_raw_parts(info.FileName.as_ptr(), n) };
        if String::from_utf16_lossy(name).eq_ignore_ascii_case("config.json") {
            return true;
        }
        if info.NextEntryOffset == 0 {
            return false;
        }
        offset += info.NextEntryOffset as usize;
    }
}
