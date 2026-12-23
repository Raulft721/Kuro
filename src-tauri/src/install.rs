//! ¿Este `kuro.exe` es el que puso el instalador?

use std::path::Path;

/// Identificador de la app (el `identifier` de `tauri.conf.json`). El instalador lo pone
/// como AppUserModelID en el acceso del menú Inicio.
pub const APP_ID: &str = "com.kuro.terminal";

/// El instalador deja `uninstall.exe` al lado de `kuro.exe`.
pub fn is_installed_at(exe: &Path) -> bool {
    exe.with_file_name("uninstall.exe").is_file()
}

pub fn is_installed() -> bool {
    std::env::current_exe().is_ok_and(|exe| is_installed_at(&exe))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instalado_solo_con_el_desinstalador_al_lado() {
        let d = std::env::temp_dir().join(format!("kuro-install-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let exe = d.join("kuro.exe");
        assert!(!is_installed_at(&exe));
        std::fs::write(d.join("uninstall.exe"), "").unwrap();
        assert!(is_installed_at(&exe));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn el_identificador_es_el_de_tauri() {
        let conf = include_str!("../tauri.conf.json");
        assert!(conf.contains(&format!("\"identifier\": \"{APP_ID}\"")));
    }
}
