//! Configuración (`config.json`) y sesión (`session.json`) en `%APPDATA%\Kuro\`.
//! Ningún error aquí debe impedir que Kuro arranque: todo cae a valores por defecto.

pub mod watch;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::pty::shell::ShellKind;

/// Colores del tema. Los que falten en el JSON se quedan con el valor por defecto.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Theme {
    pub background: String,
    pub foreground: String,
    pub cursor: String,
    pub selection: String,
    /// Los 16 colores ANSI: 8 normales y 8 brillantes.
    pub ansi: Vec<String>,
}

impl Default for Theme {
    fn default() -> Self {
        let ansi = [
            "#1b2730", "#f0657d", "#7ddc9b", "#f2b84b", "#62b0e8", "#a678e0", "#3fd9b8", "#e6edf3",
            "#6b7884", "#ff8fa0", "#a3ecb9", "#ffd37f", "#8fcaf5", "#c49bf0", "#7debd0", "#ffffff",
        ];
        Theme {
            background: "#0e1820".into(),
            foreground: "#e6edf3".into(),
            cursor: "#34dbb0".into(),
            selection: "#34dbb044".into(),
            ansi: ansi.iter().map(|s| s.to_string()).collect(),
        }
    }
}

impl Theme {
    /// El tema por defecto hasta la 0.2.0. Kuro lo dejaba escrito en `config.json`, así que quien
    /// no lo haya tocado lo tiene ahí y debe pasar al nuevo.
    fn before_0_2_1() -> Self {
        let ansi = [
            "#1b1f27", "#ff5f6d", "#22e57d", "#f3c969", "#5ea8ff", "#c792ea", "#4fd6d6", "#d7dde6",
            "#5c6370", "#ff8a94", "#6bf2a6", "#ffe08a", "#8fc3ff", "#dcb6f5", "#86eaea", "#ffffff",
        ];
        Theme {
            background: "#0d1017".into(),
            foreground: "#d7dde6".into(),
            cursor: "#22e57d".into(),
            selection: "#22e57d44".into(),
            ansi: ansi.iter().map(|s| s.to_string()).collect(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub shell: ShellKind,
    pub font_family: String,
    pub font_size: f64,
    pub theme: Theme,
    pub phase_indicator: bool,
    pub history_limit: u32,
    /// Partir las líneas largas en los archivos de `ver` (`Alt+Z`).
    pub word_wrap: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            shell: ShellKind::PowerShell,
            font_family: "'Cascadia Mono', Consolas, monospace".into(),
            font_size: 14.0,
            theme: Theme::default(),
            phase_indicator: true,
            history_limit: 20000,
            word_wrap: false,
        }
    }
}

impl Config {
    /// Corrige valores fuera de rango o incompletos en vez de rechazar el archivo.
    fn sanitize(mut self) -> Self {
        let def = Theme::default();
        self.font_size = self.font_size.clamp(6.0, 72.0);
        // 32767 es lo máximo que admite PowerShell 5.1 en `$MaximumHistoryCount`.
        self.history_limit = self.history_limit.clamp(100, 32_767);
        if self.theme.ansi.len() != 16 {
            self.theme.ansi = def.ansi;
        } else if self.theme == Theme::before_0_2_1() {
            self.theme = def;
        }
        self
    }
}

/// Resultado de leer la configuración: el valor y, si hubo un problema, el aviso.
pub struct Loaded {
    pub config: Config,
    pub warning: Option<String>,
}

/// Interpreta el texto de `config.json`. Si está roto se usan los valores por defecto.
pub fn parse_config(text: &str) -> Loaded {
    match serde_json::from_str::<Config>(text) {
        Ok(c) => Loaded { config: c.sanitize(), warning: None },
        Err(e) => Loaded {
            config: Config::default(),
            warning: Some(format!("config.json no es válido ({e}); uso los valores por defecto")),
        },
    }
}

/// Lee `config.json`; si no existe lo crea con los valores por defecto.
pub fn load_config(path: &Path) -> Loaded {
    match std::fs::read_to_string(path) {
        Ok(text) => parse_config(&text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let config = Config::default();
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let text = serde_json::to_string_pretty(&config).unwrap_or_default();
            let warning = std::fs::write(path, text)
                .err()
                .map(|e| format!("no se pudo crear config.json ({e})"));
            Loaded { config, warning }
        }
        Err(e) => Loaded {
            config: Config::default(),
            warning: Some(format!("no se pudo leer config.json ({e})")),
        },
    }
}

/// Guarda el zoom.
pub fn set_font_size(path: &Path, size: f64) -> Result<(), String> {
    set_field(path, "fontSize", serde_json::json!(size))
}

/// Guarda si se parten las líneas largas.
pub fn set_word_wrap(path: &Path, on: bool) -> Result<(), String> {
    set_field(path, "wordWrap", serde_json::json!(on))
}

/// Modifica un solo campo de `config.json` sin tocar el resto.
fn set_field(path: &Path, key: &str, new: serde_json::Value) -> Result<(), String> {
    let mut value: serde_json::Value = match std::fs::read_to_string(path) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("config.json roto: {e}"))?,
        Err(_) => serde_json::to_value(Config::default()).map_err(|e| e.to_string())?,
    };
    let obj = value.as_object_mut().ok_or("config.json no es un objeto")?;
    obj.insert(key.into(), new);
    let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

/// Una pestaña guardada en la sesión.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTab {
    pub shell: ShellKind,
    pub cwd: Option<String>,
    /// Ruta del archivo abierto con `ver` (pestaña de archivo); `None` en una terminal.
    #[serde(default)]
    pub file: Option<String>,
    /// Nombre y color que le puso el usuario.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
}

/// Columnas y filas.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct TermSize {
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Session {
    /// En el orden de las pestañas.
    pub tabs: Vec<SessionTab>,
    /// Posición de la pestaña activa en `tabs`.
    pub active: usize,
    /// Tamaño de una terminal a pestaña completa: con él se lanzan al abrir Kuro.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<TermSize>,
}

/// Lee la sesión; un archivo que falta o está roto da una sesión vacía.
pub fn load_session(path: &Path) -> Session {
    let mut s: Session = std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    if s.active >= s.tabs.len() {
        s.active = 0;
    }
    s
}

/// Guarda la sesión escribiendo a un temporal y renombrando, para no dejarla a medias.
pub fn save_session(path: &Path, session: &Session) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(session).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// `%APPDATA%\Kuro\`.
pub fn data_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("Kuro"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kuro-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn config_que_falta_se_crea_con_valores_por_defecto() {
        let d = temp("falta");
        let p = d.join("sub").join("config.json");
        let l = load_config(&p);
        assert_eq!(l.config, Config::default());
        assert!(l.warning.is_none());
        assert!(p.is_file());
        assert_eq!(load_config(&p).config, Config::default());
    }

    #[test]
    fn config_rota_usa_valores_por_defecto_y_avisa() {
        let l = parse_config("{ esto no es json");
        assert_eq!(l.config, Config::default());
        assert!(l.warning.is_some());
    }

    #[test]
    fn config_con_campos_que_faltan_completa_con_defecto() {
        let l = parse_config(r##"{ "fontSize": 18, "theme": { "background": "#000000" } }"##);
        assert!(l.warning.is_none());
        assert_eq!(l.config.font_size, 18.0);
        assert_eq!(l.config.theme.background, "#000000");
        assert_eq!(l.config.theme.cursor, Theme::default().cursor);
        assert_eq!(l.config.shell, ShellKind::PowerShell);
    }

    #[test]
    fn el_tema_antiguo_sin_tocar_pasa_al_nuevo() {
        let mut c = Config { theme: Theme::before_0_2_1(), ..Config::default() };
        assert_eq!(parse_config(&serde_json::to_string(&c).unwrap()).config.theme, Theme::default());
        // Con un solo color cambiado por el usuario, se respeta entero.
        c.theme.cursor = "#ffffff".into();
        assert_eq!(parse_config(&serde_json::to_string(&c).unwrap()).config.theme, c.theme);
    }

    #[test]
    fn config_corrige_valores_absurdos() {
        let l = parse_config(r#"{ "fontSize": 9999, "historyLimit": 1, "theme": { "ansi": ["a"] } }"#);
        assert_eq!(l.config.font_size, 72.0);
        assert_eq!(l.config.history_limit, 100);
        assert_eq!(l.config.theme.ansi.len(), 16);
    }

    #[test]
    fn tipo_equivocado_cuenta_como_roto() {
        assert!(parse_config(r#"{ "fontSize": "grande" }"#).warning.is_some());
    }

    #[test]
    fn set_font_size_conserva_el_resto() {
        let d = temp("zoom");
        let p = d.join("config.json");
        std::fs::write(&p, r#"{ "shell": "cmd", "fontSize": 14 }"#).unwrap();
        set_font_size(&p, 20.0).unwrap();
        let l = parse_config(&std::fs::read_to_string(&p).unwrap());
        assert_eq!(l.config.font_size, 20.0);
        assert_eq!(l.config.shell, ShellKind::Cmd);
    }

    #[test]
    fn set_word_wrap_conserva_el_resto() {
        let p = temp("ajuste").join("config.json");
        std::fs::write(&p, r#"{ "fontSize": 18 }"#).unwrap();
        set_word_wrap(&p, true).unwrap();
        let l = parse_config(&std::fs::read_to_string(&p).unwrap());
        assert!(l.config.word_wrap);
        assert_eq!(l.config.font_size, 18.0);
    }

    #[test]
    fn set_font_size_no_pisa_un_json_roto() {
        let d = temp("zoomroto");
        let p = d.join("config.json");
        std::fs::write(&p, "{ roto").unwrap();
        assert!(set_font_size(&p, 20.0).is_err());
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{ roto");
    }

    #[test]
    fn sesion_se_guarda_y_se_lee() {
        let d = temp("sesion");
        let p = d.join("session.json");
        let s = Session {
            tabs: vec![
                SessionTab { shell: ShellKind::PowerShell, cwd: Some("C:\\a".into()), file: None, name: Some("api".into()), color: Some("#5ea8ff".into()) },
                SessionTab { shell: ShellKind::PowerShell, cwd: Some("C:\\b".into()), file: Some("C:\\b\\PROGRESS.md".into()), name: None, color: None },
                SessionTab { shell: ShellKind::Cmd, cwd: None, file: None, name: None, color: None },
            ],
            active: 1,
            size: Some(TermSize { cols: 120, rows: 30 }),
        };
        save_session(&p, &s).unwrap();
        assert_eq!(load_session(&p), s);
    }

    #[test]
    fn sesion_que_falta_o_rota_es_vacia() {
        let d = temp("sesionmala");
        let p = d.join("session.json");
        assert!(load_session(&p).tabs.is_empty());
        std::fs::write(&p, "basura").unwrap();
        assert!(load_session(&p).tabs.is_empty());
    }

    #[test]
    fn sesion_con_activa_fuera_de_rango_vuelve_a_cero() {
        let d = temp("sesionactiva");
        let p = d.join("session.json");
        std::fs::write(&p, r#"{ "tabs": [{ "shell": "cmd", "cwd": null }], "active": 7 }"#).unwrap();
        assert_eq!(load_session(&p).active, 0);
    }
}
