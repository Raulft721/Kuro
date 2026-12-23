//! Completado de rutas para las sugerencias en gris: la primera carpeta o archivo que
//! empieza por lo que se ha escrito.

use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};

const HIDDEN: u32 = 0x2;
const SYSTEM: u32 = 0x4;
const DIRECTORY: u32 = 0x10;

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub name: String,
    pub is_dir: bool,
}

/// La primera entrada de `dir` (por orden alfabético, sin distinguir mayúsculas) cuyo
/// nombre empieza por `prefix`. Las ocultas solo salen si se ha escrito el punto.
pub fn first_match(dir: &str, prefix: &str, dirs_only: bool) -> Option<Match> {
    let prefix = prefix.to_lowercase();
    let mut best: Option<(String, Match)> = None;
    for entry in std::fs::read_dir(expand_home(dir)).ok()?.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        let lower = name.to_lowercase();
        if !lower.starts_with(&prefix) || best.as_ref().is_some_and(|(b, _)| *b <= lower) {
            continue;
        }
        // En Windows los atributos vienen con la propia lista: no hay otra consulta.
        let Ok(meta) = entry.metadata() else { continue };
        let attrs = meta.file_attributes();
        let is_dir = attrs & DIRECTORY != 0;
        if (dirs_only && !is_dir) || (attrs & (HIDDEN | SYSTEM) != 0 && !prefix.starts_with('.')) {
            continue;
        }
        best = Some((lower, Match { name, is_dir }));
    }
    best.map(|(_, m)| m)
}

/// `~\algo` de PowerShell: la carpeta del usuario.
fn expand_home(dir: &str) -> PathBuf {
    match (dir.strip_prefix('~'), std::env::var_os("USERPROFILE")) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['\\', '/']) => {
            Path::new(&home).join(rest.trim_start_matches(['\\', '/']))
        }
        _ => PathBuf::from(dir),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primera_que_encaja() {
        let d = std::env::temp_dir().join(format!("kuro-complete-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Proyectos_apps")).unwrap();
        std::fs::create_dir_all(d.join("Proyectos_viejos")).unwrap();
        std::fs::create_dir_all(d.join(".config")).unwrap();
        std::fs::write(d.join("Prueba.txt"), "").unwrap();
        let dir = d.to_string_lossy().into_owned();
        let m = |p: &str, only| first_match(&dir, p, only).map(|m| (m.name, m.is_dir));
        assert_eq!(m("pro", true), Some(("Proyectos_apps".into(), true)));
        assert_eq!(m("Pru", false), Some(("Prueba.txt".into(), false)));
        assert_eq!(m("Pru", true), None);
        assert_eq!(m(".c", true), Some((".config".into(), true)));
        assert_eq!(m("zzz", false), None);
        assert_eq!(first_match(r"C:\no\existe", "a", false), None);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn virgulilla_es_la_carpeta_del_usuario() {
        let home = std::env::var("USERPROFILE").unwrap();
        assert_eq!(expand_home("~"), PathBuf::from(&home));
        assert_eq!(expand_home(r"~\x"), Path::new(&home).join("x"));
        assert_eq!(expand_home("~x"), PathBuf::from("~x"));
    }
}
