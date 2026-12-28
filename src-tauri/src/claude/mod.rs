//! Instalación del hook de Claude Code en `~/.claude/settings.json`.
//!
//! Solo se añaden (o se actualizan) las entradas de Kuro: comandos `kuro.exe --hook <evento>`.
//! Todo lo demás del archivo se deja tal cual, en su mismo orden. Antes de escribir se
//! guarda una copia de seguridad, y si el archivo no es un JSON válido no se toca.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Map, Value};

/// Eventos de Claude Code que escucha Kuro.
pub const EVENTS: [&str; 5] = ["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"];

/// Los añadidos en la 0.3.0: tras aceptar un permiso, el primer aviso es el del final de la
/// herramienta. Llegan con cada una, así que van con `async` para que Claude no espere.
pub const TOOL_EVENTS: [&str; 2] = ["PostToolUse", "PostToolUseFailure"];

fn all_events() -> impl Iterator<Item = &'static str> {
    EVENTS.into_iter().chain(TOOL_EVENTS)
}

/// Carpeta de configuración de Claude Code (`CLAUDE_CONFIG_DIR` o `~/.claude`).
pub fn claude_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(d));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".claude"))
}

pub fn settings_path() -> Option<PathBuf> {
    claude_dir().map(|d| d.join("settings.json"))
}

/// Comando del hook. Barras normales y sin comillas si se puede: vale igual en bash y
/// en PowerShell (que no ejecuta una ruta entre comillas sin `&`).
pub fn hook_command(exe: &Path, event: &str) -> String {
    let p = exe.to_string_lossy().replace('\\', "/");
    let p = p.strip_prefix("//?/").unwrap_or(&p).to_string();
    let p = if p.contains(' ') { format!("\"{p}\"") } else { p };
    format!("{p} --hook {event}")
}

/// ¿Es este comando una entrada de Kuro? (`…kuro.exe --hook <evento>`)
fn is_kuro_command(cmd: &str) -> bool {
    let lower = cmd.to_lowercase();
    match lower.find("kuro.exe") {
        Some(i) => lower[i + "kuro.exe".len()..].trim_start_matches('"').trim_start().starts_with("--hook"),
        None => false,
    }
}

/// Recorre los comandos de las entradas de Kuro de un evento.
fn kuro_commands<'a>(settings: &'a mut Value, event: &str) -> Vec<&'a mut Value> {
    let mut out = Vec::new();
    let Some(groups) = settings.pointer_mut(&format!("/hooks/{event}")).and_then(Value::as_array_mut) else {
        return out;
    };
    for g in groups {
        let Some(hooks) = g.get_mut("hooks").and_then(Value::as_array_mut) else { continue };
        for h in hooks {
            if h.get("command").and_then(Value::as_str).is_some_and(is_kuro_command) {
                out.push(h);
            }
        }
    }
    out
}

/// Estado del hook respecto a `exe`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Están los cinco eventos básicos.
    pub installed: bool,
    /// Los de Kuro que haya apuntan todos a este `kuro.exe`.
    pub current: bool,
    /// Están también los de las herramientas (los hooks anteriores a la 0.3.0 no los tienen).
    pub complete: bool,
}

pub fn status(settings: &Value, exe: &Path) -> Status {
    let mut s = settings.clone();
    let mut installed = true;
    let mut current = true;
    let mut complete = true;
    for ev in all_events() {
        let want = hook_command(exe, ev);
        let found = kuro_commands(&mut s, ev);
        if found.is_empty() {
            complete = false;
            if EVENTS.contains(&ev) {
                installed = false;
                current = false;
            }
        } else if found.iter().any(|h| h["command"].as_str() != Some(want.as_str())) {
            current = false;
        }
    }
    Status { installed, current, complete }
}

/// ¿Sigue existiendo algún `kuro.exe` de los que apunta el hook?
pub fn hooked_exe_exists(settings: &Value) -> bool {
    let mut s = settings.clone();
    EVENTS.iter().any(|ev| {
        kuro_commands(&mut s, ev).iter().any(|h| {
            let cmd = h["command"].as_str().unwrap_or_default();
            // `to_ascii_lowercase` no cambia las posiciones.
            cmd.to_ascii_lowercase()
                .find("kuro.exe")
                .is_some_and(|i| Path::new(cmd[..i + "kuro.exe".len()].trim_start_matches('"')).exists())
        })
    })
}

/// Añade las entradas que falten y actualiza la ruta de las que ya estén. Devuelve si cambió algo.
pub fn add_hooks(settings: &mut Value, exe: &Path) -> Result<bool, String> {
    // Se comprueba la forma antes de tocar nada: si algo es raro, el archivo queda intacto.
    let root = settings.as_object().ok_or("settings.json no es un objeto")?;
    if let Some(h) = root.get("hooks") {
        let h = h.as_object().ok_or("«hooks» de settings.json no es un objeto")?;
        for ev in all_events() {
            if h.get(ev).is_some_and(|g| !g.is_array()) {
                return Err(format!("«hooks.{ev}» de settings.json no es una lista"));
            }
        }
    }
    let hooks = settings
        .as_object_mut()
        .unwrap()
        .entry("hooks")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .unwrap();
    for ev in all_events() {
        hooks.entry(ev).or_insert_with(|| Value::Array(Vec::new()));
    }
    let mut changed = update_paths(settings, exe);
    for ev in all_events() {
        if !kuro_commands(settings, ev).is_empty() {
            continue;
        }
        let mut hook = json!({ "type": "command", "command": hook_command(exe, ev), "timeout": 5 });
        if TOOL_EVENTS.contains(&ev) {
            hook["async"] = Value::Bool(true);
        }
        settings["hooks"][ev].as_array_mut().unwrap().push(json!({ "hooks": [hook] }));
        changed = true;
    }
    Ok(changed)
}

/// Pone la ruta de `exe` en las entradas de Kuro que ya estén, sin añadir ninguna.
pub fn update_paths(settings: &mut Value, exe: &Path) -> bool {
    let mut changed = false;
    for ev in all_events() {
        let cmd = hook_command(exe, ev);
        for h in kuro_commands(settings, ev) {
            if h["command"].as_str() != Some(cmd.as_str()) {
                h["command"] = Value::String(cmd.clone());
                changed = true;
            }
        }
    }
    changed
}

/// Quita las entradas de Kuro (y lo que quede vacío por ello). Devuelve si cambió algo.
pub fn remove_hooks(settings: &mut Value) -> bool {
    let Some(hooks) = settings.get_mut("hooks").and_then(Value::as_object_mut) else {
        return false;
    };
    let mut changed = false;
    for ev in all_events() {
        let Some(groups) = hooks.get_mut(ev).and_then(Value::as_array_mut) else { continue };
        for g in groups.iter_mut() {
            if let Some(list) = g.get_mut("hooks").and_then(Value::as_array_mut) {
                let before = list.len();
                list.retain(|h| !h.get("command").and_then(Value::as_str).is_some_and(is_kuro_command));
                changed |= list.len() != before;
            }
        }
        groups.retain(|g| g.get("hooks").and_then(Value::as_array).is_none_or(|l| !l.is_empty()));
        if groups.is_empty() {
            hooks.remove(ev);
        }
    }
    if hooks.is_empty() && changed {
        settings.as_object_mut().unwrap().remove("hooks");
    }
    changed
}

/// Lee `settings.json`. Si no existe, `{}`. Si no es JSON válido, error y no se toca.
pub fn read_settings(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => {
            let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
            if text.trim().is_empty() {
                return Ok(json!({}));
            }
            serde_json::from_str(text).map_err(|e| format!("settings.json no es un JSON válido ({e}); no lo toco"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(format!("no se pudo leer settings.json: {e}")),
    }
}

/// Copia de seguridad junto al archivo: `settings.json.kuro-<segundos>.bak`.
fn backup(path: &Path) -> Result<Option<PathBuf>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let name = format!("{}.kuro-{secs}.bak", path.file_name().unwrap().to_string_lossy());
    let to = path.with_file_name(name);
    std::fs::copy(path, &to).map_err(|e| format!("no se pudo hacer la copia de seguridad: {e}"))?;
    Ok(Some(to))
}

/// Escribe el JSON con sangría de 2 espacios (como lo deja Claude Code), sin dejar un archivo a medias.
fn write_settings(path: &Path, settings: &Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    text.push('\n');
    let tmp = path.with_file_name("settings.json.kuro-tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("no se pudo escribir settings.json: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("no se pudo escribir settings.json: {e}")
    })
}

/// Instala o actualiza el hook. Devuelve la copia de seguridad, si hubo cambios y archivo previo.
pub fn install(path: &Path, exe: &Path) -> Result<Option<PathBuf>, String> {
    let mut settings = read_settings(path)?;
    if !add_hooks(&mut settings, exe)? {
        return Ok(None);
    }
    let bak = backup(path)?;
    write_settings(path, &settings)?;
    Ok(bak)
}

/// Pone al día la ruta de un hook ya aceptado (con copia de seguridad), sin añadir eventos.
pub fn repath(path: &Path, exe: &Path) -> Result<Option<PathBuf>, String> {
    let mut settings = read_settings(path)?;
    if !update_paths(&mut settings, exe) {
        return Ok(None);
    }
    let bak = backup(path)?;
    write_settings(path, &settings)?;
    Ok(bak)
}

/// Quita el hook (con copia de seguridad).
pub fn uninstall(path: &Path) -> Result<Option<PathBuf>, String> {
    let mut settings = read_settings(path)?;
    if !remove_hooks(&mut settings) {
        return Ok(None);
    }
    let bak = backup(path)?;
    write_settings(path, &settings)?;
    Ok(bak)
}

/// `kuro.exe --install-hook` / `--uninstall-hook`: para quien rechazó el aviso y cambia de idea.
pub fn run_cli(install_it: bool) -> i32 {
    let Some(path) = settings_path() else {
        eprintln!("No encuentro la carpeta de Claude Code");
        return 1;
    };
    let res = if install_it {
        std::env::current_exe().map_err(|e| e.to_string()).and_then(|exe| install(&path, &exe))
    } else {
        uninstall(&path)
    };
    match res {
        Ok(bak) => {
            println!("{} listo ({})", if install_it { "Hook instalado" } else { "Hook quitado" }, path.display());
            if let Some(b) = bak {
                println!("Copia de seguridad: {}", b.display());
            }
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = r"C:\Apps\Kuro\kuro.exe";

    fn exe() -> PathBuf {
        PathBuf::from(EXE)
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kuro-claude-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn comando_con_barras_normales_y_comillas_solo_con_espacios() {
        assert_eq!(hook_command(&exe(), "Stop"), "C:/Apps/Kuro/kuro.exe --hook Stop");
        let con_espacios = PathBuf::from(r"C:\Program Files\Kuro\kuro.exe");
        assert_eq!(
            hook_command(&con_espacios, "Stop"),
            "\"C:/Program Files/Kuro/kuro.exe\" --hook Stop"
        );
        assert!(is_kuro_command("C:/Apps/Kuro/kuro.exe --hook Stop"));
        assert!(is_kuro_command("\"C:/Program Files/Kuro/KURO.EXE\" --hook Stop"));
        assert!(!is_kuro_command("node kuro.exe.js"));
        assert!(!is_kuro_command("powershell -File statusline.ps1"));
    }

    #[test]
    fn sabe_si_el_exe_del_hook_sigue_existiendo() {
        let d = temp("exe con espacios");
        let real = d.join("kuro.exe");
        std::fs::write(&real, "").unwrap();
        let mut s = json!({});
        add_hooks(&mut s, &real).unwrap();
        assert!(hooked_exe_exists(&s));
        std::fs::remove_file(&real).unwrap();
        assert!(!hooked_exe_exists(&s));
        assert!(!hooked_exe_exists(&json!({})));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn en_un_archivo_vacio_los_pone_todos() {
        let mut s = json!({});
        assert!(add_hooks(&mut s, &exe()).unwrap());
        for ev in all_events() {
            let h = &s["hooks"][ev][0]["hooks"][0];
            assert_eq!(h["command"], hook_command(&exe(), ev));
            // Los de cada herramienta no hacen esperar a Claude.
            assert_eq!(h["async"] == json!(true), TOOL_EVENTS.contains(&ev), "{ev}");
        }
        assert_eq!(status(&s, &exe()), Status { installed: true, current: true, complete: true });
        // Repetir no cambia nada.
        assert!(!add_hooks(&mut s, &exe()).unwrap());
    }

    #[test]
    fn no_pierde_nada_de_lo_que_ya_hay() {
        let before = json!({
            "model": "sonnet",
            "hooks": {
                "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "node x.js"}]}],
                "Stop": [{"hooks": [{"type": "command", "command": "otro-programa --fin"}]}]
            },
            "statusLine": {"type": "command", "command": "powershell -File s.ps1"}
        });
        let mut s = before.clone();
        add_hooks(&mut s, &exe()).unwrap();
        assert_eq!(s["model"], before["model"]);
        assert_eq!(s["statusLine"], before["statusLine"]);
        assert_eq!(s["hooks"]["PreToolUse"], before["hooks"]["PreToolUse"]);
        // En Stop se conserva el hook ajeno y se añade el de Kuro.
        assert_eq!(s["hooks"]["Stop"][0], before["hooks"]["Stop"][0]);
        assert_eq!(s["hooks"]["Stop"].as_array().unwrap().len(), 2);
        // El orden de las claves de arriba se mantiene.
        let keys: Vec<_> = s.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["model", "hooks", "statusLine"]);
        // Y quitarlo deja exactamente lo de antes.
        assert!(remove_hooks(&mut s));
        assert_eq!(s, before);
    }

    #[test]
    fn el_hook_antiguo_sigue_valiendo_y_solo_se_amplia_al_instalar() {
        let mut s = json!({});
        add_hooks(&mut s, Path::new(r"C:\Viejo\kuro.exe")).unwrap();
        for ev in TOOL_EVENTS {
            s["hooks"].as_object_mut().unwrap().remove(ev);
        }
        assert_eq!(status(&s, &exe()), Status { installed: true, current: false, complete: false });
        // Ponerlo al día no añade eventos sin permiso.
        assert!(update_paths(&mut s, &exe()));
        assert_eq!(status(&s, &exe()), Status { installed: true, current: true, complete: false });
        assert!(s["hooks"].get("PostToolUse").is_none());
        assert!(add_hooks(&mut s, &exe()).unwrap());
        assert!(status(&s, &exe()).complete);
    }

    #[test]
    fn actualiza_las_entradas_viejas_en_vez_de_duplicarlas() {
        let mut s = json!({});
        add_hooks(&mut s, Path::new(r"C:\Viejo\kuro.exe")).unwrap();
        assert_eq!(status(&s, &exe()), Status { installed: true, current: false, complete: true });
        assert!(add_hooks(&mut s, &exe()).unwrap());
        assert_eq!(status(&s, &exe()), Status { installed: true, current: true, complete: true });
        for ev in all_events() {
            assert_eq!(s["hooks"][ev].as_array().unwrap().len(), 1, "{ev} duplicado");
        }
    }

    #[test]
    fn con_solo_algunos_eventos_no_cuenta_como_instalado() {
        let mut s = json!({});
        add_hooks(&mut s, &exe()).unwrap();
        s["hooks"].as_object_mut().unwrap().remove("Stop");
        assert!(!status(&s, &exe()).installed);
        add_hooks(&mut s, &exe()).unwrap();
        assert!(status(&s, &exe()).installed);
    }

    #[test]
    fn formas_raras_dan_error_sin_tocar() {
        let mut s = json!([1, 2]);
        assert!(add_hooks(&mut s, &exe()).is_err());
        let mut s = json!({"hooks": 5});
        assert!(add_hooks(&mut s, &exe()).is_err());
        let mut s = json!({"hooks": {"Stop": {}}});
        assert!(add_hooks(&mut s, &exe()).is_err());
        assert_eq!(s, json!({"hooks": {"Stop": {}}}));
    }

    #[test]
    fn instalar_hace_copia_y_conserva_el_formato() {
        let d = temp("instalar");
        let path = d.join("settings.json");
        std::fs::write(&path, "{\n  \"model\": \"sonnet\",\n  \"aaa\": 1\n}\n").unwrap();
        let bak = install(&path, &exe()).unwrap().expect("copia de seguridad");
        assert_eq!(std::fs::read_to_string(bak).unwrap(), "{\n  \"model\": \"sonnet\",\n  \"aaa\": 1\n}\n");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("{\n  \"model\": \"sonnet\",\n  \"aaa\": 1,\n  \"hooks\""), "{text}");
        // Segunda vez: nada que cambiar, ni copia.
        assert!(install(&path, &exe()).unwrap().is_none());
        // Quitar vuelve al contenido original.
        uninstall(&path).unwrap().expect("copia");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\n  \"model\": \"sonnet\",\n  \"aaa\": 1\n}\n");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn sin_archivo_lo_crea_y_con_json_roto_no_lo_toca() {
        let d = temp("creaciones");
        let nuevo = d.join("sub").join("settings.json");
        assert!(install(&nuevo, &exe()).unwrap().is_none()); // no había nada que copiar
        assert!(status(&read_settings(&nuevo).unwrap(), &exe()).installed);

        let roto = d.join("roto.json");
        std::fs::write(&roto, "{ esto no es json").unwrap();
        assert!(install(&roto, &exe()).is_err());
        assert_eq!(std::fs::read_to_string(&roto).unwrap(), "{ esto no es json");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn acepta_bom_y_archivo_en_blanco() {
        let d = temp("bom");
        let p = d.join("settings.json");
        std::fs::write(&p, "\u{feff}{\"a\":1}").unwrap();
        assert_eq!(read_settings(&p).unwrap(), json!({"a": 1}));
        std::fs::write(&p, "  \n").unwrap();
        assert_eq!(read_settings(&p).unwrap(), json!({}));
        let _ = std::fs::remove_dir_all(d);
    }
}
