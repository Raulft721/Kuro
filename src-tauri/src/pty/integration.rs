//! Integración de shell: lo que se inyecta al abrir PowerShell o cmd para que mande
//! las marcas OSC 133 (comandos) y OSC 7 (carpeta). Ver `shell-integration/README.md`.

/// Script de PowerShell, metido en el ejecutable.
const POWERSHELL_SCRIPT: &str = include_str!("../../shell-integration/kuro.ps1");

/// Variable con la ruta (entre comillas) del texto que tenía la pestaña que se reabre.
pub const PREVIOUS_VAR: &str = "KURO_PREVIOUS";

/// Argumentos de PowerShell: sin logo, carga el perfil y después el script.
/// `-EncodedCommand` evita escribir archivos y no depende de la directiva de ejecución.
pub fn powershell_args() -> Vec<String> {
    vec![
        "-NoLogo".into(),
        "-NoExit".into(),
        "-EncodedCommand".into(),
        encode_command(POWERSHELL_SCRIPT),
    ]
}

/// Argumentos de cmd: define las macros `ver`, `fase` y `probar` (`doskey`), que mandan la misma
/// secuencia propia que las funciones de PowerShell. `%CD%` se escapa para que se
/// expanda al usar la macro y no al definirla.
/// Con `previous`, antes enseña el texto de `KURO_PREVIOUS` (que ya lleva las comillas).
pub fn cmd_args(previous: bool) -> Vec<String> {
    let show = if previous {
        format!("@type %{PREVIOUS_VAR}%& @del %{PREVIOUS_VAR}%& @set {PREVIOUS_VAR}=& ")
    } else {
        String::new()
    };
    let ver = "$e]7777;ver;^%CD^%;$*\u{7}".replace("$e", "\u{1b}");
    let fase = "$e]7777;fase;^%CD^%\u{7}".replace("$e", "\u{1b}");
    let probar = "$e]7777;probar;^%CD^%;\u{7}".replace("$e", "\u{1b}");
    vec![
        "/k".into(),
        format!("{show}@doskey ver=echo {ver}& @doskey fase=echo {fase}& @doskey probar=echo {probar}"),
    ]
}

/// Valor de `PROMPT` para cmd: el prompt del usuario (o el normal, `$P$G`)
/// rodeado de las marcas. `$e` es ESC; se termina cada OSC con `ESC \`.
pub fn cmd_prompt(user_prompt: Option<&str>) -> String {
    // Si ya trae las marcas (Kuro abierto desde Kuro), se usa el normal.
    let user = user_prompt
        .filter(|p| !p.is_empty() && !p.contains("]133;"))
        .unwrap_or("$P$G");
    format!(
        r"$e]133;D$e\$e]7;file://localhost/$P$e\$e]133;A$e\{user}$e]133;B$e\"
    )
}

/// Texto previo tal como se escribe en el archivo: UTF-16LE con BOM, lo único que `type` enseña
/// bien en cmd con cualquier página de códigos (PowerShell lo reconoce igual).
pub fn previous_bytes(text: &str) -> Vec<u8> {
    "\u{feff}".encode_utf16().chain(text.encode_utf16()).flat_map(u16::to_le_bytes).collect()
}

/// Lo que espera `-EncodedCommand`: el texto en UTF-16LE y en base64.
pub fn encode_command(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64(&bytes)
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_como_el_estandar() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn encoded_command_en_utf16() {
        // "dir" en UTF-16LE: 64 00 69 00 72 00.
        assert_eq!(encode_command("dir"), "ZABpAHIA");
    }

    #[test]
    fn prompt_de_cmd() {
        let p = cmd_prompt(None);
        assert!(p.contains(r"$e]133;A$e\$P$G$e]133;B$e\"), "{p}");
        assert!(p.starts_with(r"$e]133;D$e\"));
        assert!(cmd_prompt(Some("[$T] $P$G")).contains("[$T] $P$G"));
        assert!(cmd_prompt(Some("")).contains("$P$G"));
        assert_eq!(cmd_prompt(Some(&cmd_prompt(None))), cmd_prompt(None));
    }

    #[test]
    fn el_script_cabe_en_la_linea_de_comandos() {
        let len: usize = powershell_args().iter().map(|a| a.len() + 1).sum();
        assert!(len < 32_000, "{len}");
    }
}
