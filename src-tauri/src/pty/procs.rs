//! Procesos hijos de una shell: sirve para saber si hay "algo en marcha" antes de cerrar.

/// ¿Alguno de los procesos `(pid, pid del padre)` cuelga de `parent`?
pub fn has_child(procs: &[(u32, u32)], parent: u32) -> bool {
    procs.iter().any(|&(pid, ppid)| ppid == parent && pid != parent)
}

/// Lista `(pid, pid del padre)` de todos los procesos del sistema.
#[cfg(windows)]
fn snapshot() -> Vec<(u32, u32)> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                out.push((entry.th32ProcessID, entry.th32ParentProcessID));
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    out
}

#[cfg(not(windows))]
fn snapshot() -> Vec<(u32, u32)> {
    Vec::new()
}

/// ¿Tiene la shell `pid` algún proceso hijo vivo (un programa en marcha)?
pub fn shell_has_children(pid: u32) -> bool {
    has_child(&snapshot(), pid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detecta_hijos_directos() {
        let procs = [(1, 0), (10, 1), (11, 10), (12, 10), (20, 1)];
        assert!(has_child(&procs, 10));
        assert!(has_child(&procs, 1));
        assert!(!has_child(&procs, 11));
        assert!(!has_child(&procs, 99));
    }

    #[test]
    fn un_proceso_no_es_hijo_de_si_mismo() {
        assert!(!has_child(&[(5, 5)], 5));
    }

    #[cfg(windows)]
    #[test]
    fn el_proceso_actual_aparece_en_la_lista() {
        let me = std::process::id();
        assert!(snapshot().iter().any(|&(pid, _)| pid == me));
    }
}
