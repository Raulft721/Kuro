//! Cambios del repositorio: archivos cambiados y líneas `+`/`-` respecto a HEAD,
//! contando los archivos nuevos que git aún no sigue. Llama al `git` instalado.

use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

/// Más de esto no se cuenta línea a línea (se considera un archivo sin contar).
const MAX_UNTRACKED_BYTES: u64 = 1_000_000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Changes {
    pub files: u32,
    pub added: u32,
    pub removed: u32,
}

/// Ejecuta `git` en `dir` y devuelve la salida si terminó bien.
fn git(dir: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    out.status.success().then_some(out.stdout)
}

/// Un archivo cambiado, con la ruta desde la raíz del repositorio.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChangedFile {
    pub path: String,
    /// Ruta que tenía, si se ha renombrado.
    pub old: Option<String>,
    pub added: u32,
    pub removed: u32,
    /// Git aún no lo sigue (no sale en `git diff`).
    pub untracked: bool,
}

#[derive(Debug, Serialize)]
pub struct ChangeList {
    pub root: String,
    pub files: Vec<ChangedFile>,
}

/// Archivos cambiados en el repositorio de `dir`. `None` si no es un repositorio (o no hay git).
pub fn list(dir: &Path) -> Option<ChangeList> {
    // `-z` evita comillas y escapes en las rutas.
    let root = String::from_utf8(git(dir, &["rev-parse", "--show-toplevel"])?).ok()?;
    let root = Path::new(root.trim());
    let has_head = git(dir, &["rev-parse", "--verify", "-q", "HEAD"]).is_some();

    let mut files = Vec::new();
    if has_head {
        let numstat = git(root, &["diff", "--numstat", "-z", "HEAD"])?;
        files = parse_numstat(&String::from_utf8_lossy(&numstat));
    }
    // Sin commits no hay HEAD: todo lo que hay en el índice también cuenta como nuevo.
    let args: &[&str] = if has_head {
        &["ls-files", "-z", "--others", "--exclude-standard"]
    } else {
        &["ls-files", "-z", "--cached", "--others", "--exclude-standard"]
    };
    let listed = git(root, args)?;
    for name in String::from_utf8_lossy(&listed).split('\0').filter(|n| !n.is_empty()) {
        let added = count_lines(&root.join(name));
        files.push(ChangedFile { path: name.into(), old: None, added, removed: 0, untracked: true });
    }
    Some(ChangeList { root: root.to_string_lossy().replace('/', "\\"), files })
}

/// Suma de los cambios de la carpeta, para la cajita del prompt.
pub fn changes(dir: &Path) -> Option<Changes> {
    let files = list(dir)?.files;
    Some(Changes {
        files: files.len() as u32,
        added: files.iter().map(|f| f.added).sum(),
        removed: files.iter().map(|f| f.removed).sum(),
    })
}

/// Lo que se enseña de un diff como mucho.
const MAX_DIFF_BYTES: usize = 1_000_000;

/// Diferencias de un archivo de `list` respecto al último commit, en formato de `git diff`.
pub fn diff(root: &Path, file: &ChangedFile) -> Result<String, String> {
    let mut cmd = Command::new("git");
    // `--literal-pathspecs`: un nombre con `*` o `[` es un nombre, no un patrón.
    cmd.args(["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff"]);
    if file.untracked {
        cmd.args(["--no-index", "--", "NUL", &file.path]);
    } else {
        cmd.args(["-M", "HEAD", "--"]).args(&file.old).arg(&file.path);
    }
    let out = cmd
        .current_dir(root)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| e.to_string())?;
    // `--no-index` termina con 1 cuando hay diferencias.
    if !out.status.success() && out.status.code() != Some(1) {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout[..out.stdout.len().min(MAX_DIFF_BYTES)]).into_owned())
}

/// Interpreta `git diff --numstat -z` (los renombrados traen dos rutas más).
fn parse_numstat(s: &str) -> Vec<ChangedFile> {
    let mut files = Vec::new();
    let mut parts = s.split('\0');
    while let Some(entry) = parts.next() {
        if entry.is_empty() {
            continue;
        }
        let mut f = entry.splitn(3, '\t');
        let (Some(a), Some(r), Some(path)) = (f.next(), f.next(), f.next()) else { continue };
        let (mut path, mut old) = (path.to_string(), None);
        if path.is_empty() {
            // Renombrado: tras esta entrada vienen la ruta vieja y la nueva.
            old = parts.next().map(String::from);
            path = parts.next().unwrap_or_default().into();
        }
        // Los binarios salen como `-`: cuentan como archivo, sin líneas.
        let (added, removed) = (a.parse().unwrap_or(0), r.parse().unwrap_or(0));
        files.push(ChangedFile { path, old, added, removed, untracked: false });
    }
    files
}

/// Líneas de un archivo nuevo; 0 si es binario, enorme o no se puede leer.
fn count_lines(path: &Path) -> u32 {
    let Ok(meta) = std::fs::metadata(path) else { return 0 };
    if !meta.is_file() || meta.len() > MAX_UNTRACKED_BYTES {
        return 0;
    }
    let Ok(mut f) = std::fs::File::open(path) else { return 0 };
    let mut data = Vec::with_capacity(meta.len() as usize);
    if f.read_to_end(&mut data).is_err() || data[..data.len().min(8192)].contains(&0) {
        return 0;
    }
    let n = data.iter().filter(|&&b| b == b'\n').count() as u32;
    n + u32::from(data.last().is_some_and(|&b| b != b'\n'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn run(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .current_dir(dir)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    fn temp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("kuro-git-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn numstat_cuenta_binarios_y_renombrados() {
        let f = parse_numstat("3\t1\ta.txt\0-\t-\timg.png\00\t0\t\0viejo\0nuevo\0");
        assert_eq!(f.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["a.txt", "img.png", "nuevo"]);
        assert_eq!((f[0].added, f[0].removed, f[1].added), (3, 1, 0));
        assert_eq!(f[2].old.as_deref(), Some("viejo"));
    }

    #[test]
    fn fuera_de_git_no_hay_cambios() {
        let d = temp("fuera");
        assert_eq!(changes(&d), None);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn repositorio_sin_commits_no_falla() {
        let d = temp("vacio");
        run(&d, &["init", "-q"]);
        assert_eq!(changes(&d), Some(Changes::default()));
        fs::write(d.join("a.txt"), "uno\ndos\n").unwrap();
        assert_eq!(changes(&d), Some(Changes { files: 1, added: 2, removed: 0 }));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn cambios_y_archivos_nuevos() {
        let d = temp("cambios");
        run(&d, &["init", "-q"]);
        fs::write(d.join("a.txt"), "uno\ndos\ntres\n").unwrap();
        run(&d, &["add", "."]);
        run(&d, &["commit", "-q", "-m", "x"]);
        assert_eq!(changes(&d), Some(Changes::default()));
        fs::write(d.join("a.txt"), "uno\nDOS\ntres\ncuatro\n").unwrap(); // +2 -1
        fs::write(d.join("nuevo.txt"), "a\nb\nc").unwrap(); // +3, sin salto final
        fs::write(d.join("bin.dat"), [0u8, 1, 2, 3]).unwrap(); // binario: archivo sin líneas
        assert_eq!(changes(&d), Some(Changes { files: 3, added: 5, removed: 1 }));
        // Diferencias de cada uno: cambiado, nuevo y con un nombre que parece un patrón.
        fs::write(d.join("[x] ñ.txt"), "raro\n").unwrap();
        let l = list(&d).unwrap();
        let of = |name: &str| diff(&d, l.files.iter().find(|f| f.path == name).unwrap()).unwrap();
        assert!(of("a.txt").contains("-dos\n+DOS\n"), "{}", of("a.txt"));
        assert!(of("nuevo.txt").contains("+a\n+b\n+c"), "{}", of("nuevo.txt"));
        assert!(of("[x] ñ.txt").contains("+raro"), "{}", of("[x] ñ.txt"));
        fs::remove_file(d.join("[x] ñ.txt")).unwrap();
        // Desde una subcarpeta también se ve todo el repositorio.
        fs::create_dir(d.join("sub")).unwrap();
        assert_eq!(changes(&d.join("sub")), Some(Changes { files: 3, added: 5, removed: 1 }));
        let _ = fs::remove_dir_all(&d);
    }
}
