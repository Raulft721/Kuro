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

const TOPLEVEL: [&str; 2] = ["rev-parse", "--show-toplevel"];
// `-z` evita comillas y escapes en las rutas.
const NUMSTAT: [&str; 4] = ["diff", "--numstat", "-z", "HEAD"];
const UNTRACKED: [&str; 4] = ["ls-files", "-z", "--others", "--exclude-standard"];

/// Archivos cambiados en el repositorio de `dir`. `None` si no es un repositorio (o no hay git).
///
/// Casi todo el tiempo se va en arrancar cada `git`, así que se lanzan los tres a la vez en la
/// raíz que se ve a ojo (la carpeta con `.git`). La raíz buena la sigue diciendo git: si no es
/// esa (`core.worktree`, `GIT_DIR`…), lo calculado no vale y se repite en la suya.
pub fn list(dir: &Path) -> Option<ChangeList> {
    let guess = dir.ancestors().find(|d| d.join(".git").exists());
    let (root, early) = match guess {
        Some(guess) => std::thread::scope(|s| {
            let root = s.spawn(|| git(dir, &TOPLEVEL));
            let outputs = diff_and_untracked(guess);
            (root.join().ok().flatten(), Some((guess, outputs)))
        }),
        None => (git(dir, &TOPLEVEL), None),
    };
    let root = String::from_utf8(root?).ok()?;
    let root = Path::new(root.trim());
    let (numstat, untracked) = match early {
        Some((guess, outputs)) if same_dir(guess, root) => outputs,
        _ => diff_and_untracked(root),
    };

    let (mut files, listed) = match numstat {
        Some(numstat) => (parse_numstat(&String::from_utf8_lossy(&numstat)), untracked?),
        // Falla con commits: no se sabe qué ha cambiado.
        None if git(root, &["rev-parse", "--verify", "-q", "HEAD"]).is_some() => return None,
        // Sin commits no hay HEAD: todo lo que hay en el índice también cuenta como nuevo.
        None => (Vec::new(), git(root, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"])?),
    };
    for name in String::from_utf8_lossy(&listed).split('\0').filter(|n| !n.is_empty()) {
        let added = count_lines(&root.join(name));
        files.push(ChangedFile { path: name.into(), old: None, added, removed: 0, untracked: true });
    }
    Some(ChangeList { root: root.to_string_lossy().replace('/', "\\"), files })
}

/// Lo cambiado y lo que git aún no sigue, a la vez.
fn diff_and_untracked(root: &Path) -> (Option<Vec<u8>>, Option<Vec<u8>>) {
    std::thread::scope(|s| {
        let numstat = s.spawn(|| git(root, &NUMSTAT));
        let untracked = git(root, &UNTRACKED);
        (numstat.join().ok().flatten(), untracked)
    })
}

/// ¿Son la misma carpeta? (git la da con `/` y sin enlaces por medio)
fn same_dir(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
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

    #[test]
    fn la_raiz_la_decide_git() {
        // `core.worktree` apunta a otra carpeta: la que tiene `.git` no es la raíz.
        let d = temp("worktree");
        let (repo, work) = (d.join("repo"), d.join("fuera con ñ"));
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&work).unwrap();
        run(&repo, &["init", "-q"]);
        run(&repo, &["commit", "-q", "--allow-empty", "-m", "x"]);
        run(&repo, &["config", "core.worktree", &work.to_string_lossy().replace('\\', "/")]);
        fs::write(repo.join("no.txt"), "a\n").unwrap();
        fs::write(work.join("si.txt"), "a\nb\n").unwrap();
        // Desde fuera de la carpeta de trabajo git no da raíz; desde dentro no hay `.git`.
        assert_eq!(changes(&repo), changes_in_order(&repo));
        assert_eq!(changes(&work), None);
        // Árbol de trabajo aparte: ahí `.git` es un archivo.
        run(&repo, &["config", "--unset", "core.worktree"]);
        let tree = d.join("rama");
        run(&repo, &["worktree", "add", "-q", "-b", "rama", &tree.to_string_lossy()]);
        fs::write(tree.join("z.txt"), "a\n").unwrap();
        fs::create_dir(tree.join("sub")).unwrap();
        assert_eq!(changes(&tree.join("sub")), Some(Changes { files: 1, added: 1, removed: 0 }));
        // Un repositorio dentro de otro enseña lo suyo, no lo del de fuera.
        let inner = tree.join("dentro");
        fs::create_dir(&inner).unwrap();
        run(&inner, &["init", "-q"]);
        assert_eq!(changes(&inner), Some(Changes::default()));
        // `.git` que no es un repositorio: git sigue buscando hacia arriba o falla; manda él.
        let fake = d.join("falso");
        fs::create_dir_all(fake.join(".git")).unwrap();
        assert_eq!(changes(&fake), None);
        let fake = tree.join("sub").join("falso");
        fs::create_dir_all(fake.join(".git")).unwrap();
        assert_eq!(changes(&fake), changes_in_order(&fake));
        let _ = fs::remove_dir_all(&d);
    }

    /// Lo mismo pidiéndoselo a git paso a paso, con la raíz ya sabida.
    fn changes_in_order(dir: &Path) -> Option<Changes> {
        let root = String::from_utf8(git(dir, &TOPLEVEL)?).unwrap();
        let root = Path::new(root.trim());
        let mut files = parse_numstat(&String::from_utf8(git(root, &NUMSTAT)?).unwrap());
        for n in String::from_utf8(git(root, &UNTRACKED)?).unwrap().split('\0').filter(|n| !n.is_empty()) {
            let added = count_lines(&root.join(n));
            files.push(ChangedFile { path: n.into(), old: None, added, removed: 0, untracked: true });
        }
        Some(Changes {
            files: files.len() as u32,
            added: files.iter().map(|f| f.added).sum(),
            removed: files.iter().map(|f| f.removed).sum(),
        })
    }

    #[test]
    fn renombrados_y_repositorio_sin_commits_con_indice() {
        let d = temp("indice ñ");
        run(&d, &["init", "-q"]);
        fs::write(d.join("a b.txt"), "uno\ndos\ntres\n").unwrap();
        run(&d, &["add", "."]);
        fs::write(d.join("suelto.txt"), "x\n").unwrap();
        assert_eq!(changes(&d), Some(Changes { files: 2, added: 4, removed: 0 }));
        run(&d, &["add", "."]);
        run(&d, &["commit", "-q", "-m", "x"]);
        run(&d, &["mv", "a b.txt", "canción.txt"]);
        let l = list(&d).unwrap();
        assert_eq!((l.files.len(), l.files[0].path.as_str(), l.files[0].old.as_deref()), (1, "canción.txt", Some("a b.txt")));
        assert!(diff(Path::new(&l.root), &l.files[0]).unwrap().contains("rename to"));
        let _ = fs::remove_dir_all(&d);
    }
}
