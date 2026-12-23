//! Elección del ejecutable de la shell.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Shells que se pueden abrir en una pestaña.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShellKind {
    /// PowerShell 5.1 (la de Windows).
    PowerShell,
    Cmd,
    /// PowerShell 7 (`pwsh.exe`), solo si está instalado.
    Pwsh,
}

impl ShellKind {
    /// Ejecutable de la shell, o `None` si no está en este equipo.
    pub fn path(self) -> Option<PathBuf> {
        match self {
            ShellKind::PowerShell => Some(default_shell()),
            ShellKind::Cmd => Some(cmd_path(std::env::var("ComSpec").ok().as_deref())),
            ShellKind::Pwsh => find_pwsh(
                std::env::var_os("PATH").as_deref(),
                std::env::var("ProgramFiles").ok().as_deref(),
                |p| p.is_file(),
            ),
        }
    }

    /// Las que usan el script de integración de PowerShell (cmd usa `PROMPT`).
    pub fn is_powershell(self) -> bool {
        !matches!(self, ShellKind::Cmd)
    }
}

/// Shells disponibles en este equipo, en el orden del menú.
pub fn available() -> Vec<ShellKind> {
    [ShellKind::PowerShell, ShellKind::Cmd, ShellKind::Pwsh]
        .into_iter()
        .filter(|k| k.path().is_some())
        .collect()
}

/// `cmd.exe`: el de `%ComSpec%` o, si falta, el que encuentre Windows por nombre.
pub fn cmd_path(comspec: Option<&str>) -> PathBuf {
    match comspec.filter(|c| !c.is_empty()) {
        Some(c) => PathBuf::from(c),
        None => PathBuf::from("cmd.exe"),
    }
}

/// `pwsh.exe`: primero el del PATH y luego la carpeta de instalación habitual.
pub fn find_pwsh(
    path_var: Option<&std::ffi::OsStr>,
    program_files: Option<&str>,
    exists: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let from_path = path_var
        .into_iter()
        .flat_map(std::env::split_paths)
        .map(|d| d.join("pwsh.exe"));
    let from_install = program_files
        .into_iter()
        .map(|pf| Path::new(pf).join(r"PowerShell\7\pwsh.exe"));
    from_path.chain(from_install).find(|p| exists(p))
}

/// Ruta de PowerShell 5.1. Se prefiere la ruta completa de `%SystemRoot%` para no
/// depender del PATH; si no existe, se deja que Windows la busque por nombre.
pub fn powershell_path(system_root: Option<&str>, exists: impl Fn(&Path) -> bool) -> PathBuf {
    if let Some(root) = system_root.filter(|r| !r.is_empty()) {
        let full = Path::new(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        if exists(&full) {
            return full;
        }
    }
    PathBuf::from("powershell.exe")
}

/// Ruta de PowerShell en este equipo.
pub fn default_shell() -> PathBuf {
    let root = std::env::var("SystemRoot").ok();
    powershell_path(root.as_deref(), |p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usa_la_ruta_de_system_root_si_existe() {
        let p = powershell_path(Some(r"C:\Windows"), |_| true);
        assert_eq!(
            p,
            PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")
        );
    }

    #[test]
    fn vuelve_al_nombre_si_no_existe() {
        assert_eq!(
            powershell_path(Some(r"C:\Windows"), |_| false),
            PathBuf::from("powershell.exe")
        );
    }

    #[test]
    fn vuelve_al_nombre_sin_system_root() {
        assert_eq!(
            powershell_path(None, |_| true),
            PathBuf::from("powershell.exe")
        );
        assert_eq!(
            powershell_path(Some(""), |_| true),
            PathBuf::from("powershell.exe")
        );
    }

    #[test]
    fn cmd_usa_comspec_o_su_nombre() {
        assert_eq!(
            cmd_path(Some(r"C:\Windows\System32\cmd.exe")),
            PathBuf::from(r"C:\Windows\System32\cmd.exe")
        );
        assert_eq!(cmd_path(None), PathBuf::from("cmd.exe"));
        assert_eq!(cmd_path(Some("")), PathBuf::from("cmd.exe"));
    }

    #[test]
    fn pwsh_se_busca_en_path_y_en_program_files() {
        let path = std::ffi::OsString::from(r"C:\uno;C:\dos");
        let en_dos = |p: &Path| p == Path::new(r"C:\dos\pwsh.exe");
        assert_eq!(
            find_pwsh(Some(&path), Some(r"C:\PF"), en_dos),
            Some(PathBuf::from(r"C:\dos\pwsh.exe"))
        );
        let en_pf = |p: &Path| p == Path::new(r"C:\PF\PowerShell\7\pwsh.exe");
        assert_eq!(
            find_pwsh(Some(&path), Some(r"C:\PF"), en_pf),
            Some(PathBuf::from(r"C:\PF\PowerShell\7\pwsh.exe"))
        );
        assert_eq!(find_pwsh(Some(&path), Some(r"C:\PF"), |_| false), None);
        assert_eq!(find_pwsh(None, None, |_| true), None);
    }

    #[test]
    fn el_nombre_de_la_shell_viaja_en_minusculas() {
        assert_eq!(serde_json::to_string(&ShellKind::Pwsh).unwrap(), "\"pwsh\"");
        let k: ShellKind = serde_json::from_str("\"powershell\"").unwrap();
        assert_eq!(k, ShellKind::PowerShell);
    }

    #[test]
    fn en_este_equipo_existe() {
        assert!(default_shell()
            .to_string_lossy()
            .ends_with("powershell.exe"));
    }
}
