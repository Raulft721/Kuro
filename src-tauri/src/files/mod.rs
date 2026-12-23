//! Lectura y guardado de archivos de texto para `ver`.
//! El editor trabaja siempre con `\n`; aquí se recuerdan los finales de línea y el BOM
//! del archivo para devolverlos al guardar, así solo cambia lo que el usuario editó.

use std::path::Path;

use serde::Serialize;

/// Más grande que esto no se abre como texto (el editor es un `textarea` sencillo).
const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Lf,
    Crlf,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct FileText {
    /// Contenido con `\n` como único final de línea y sin BOM.
    pub text: String,
    pub eol: Eol,
    pub bom: bool,
    /// Versión del archivo en disco (ver `stamp`); vacía si no viene de uno.
    pub stamp: String,
}

/// Separa el BOM y normaliza los finales de línea a `\n`.
/// Si hay más `\r\n` que `\n` solos, el archivo se considera CRLF.
pub fn decode(bytes: &[u8]) -> Result<FileText, String> {
    if bytes.contains(&0) {
        return Err("No es un archivo de texto".into());
    }
    let (bom, body) = match bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        Some(rest) => (true, rest),
        None => (false, bytes),
    };
    let raw = std::str::from_utf8(body).map_err(|_| "El archivo no está en UTF-8".to_string())?;
    let crlf = raw.matches("\r\n").count();
    let lf_total = raw.matches('\n').count();
    let eol = if crlf > 0 && crlf * 2 >= lf_total { Eol::Crlf } else { Eol::Lf };
    let text = if crlf > 0 { raw.replace("\r\n", "\n") } else { raw.to_string() };
    Ok(FileText { text, eol, bom, stamp: String::new() })
}

/// Inverso de `decode`: devuelve los bytes que hay que escribir.
pub fn encode(text: &str, eol: Eol, bom: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() + 8);
    if bom {
        out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    match eol {
        Eol::Lf => out.extend_from_slice(text.as_bytes()),
        Eol::Crlf => out.extend_from_slice(text.replace('\n', "\r\n").as_bytes()),
    }
    out
}

pub fn read(path: &Path) -> Result<FileText, String> {
    let meta = std::fs::metadata(path).map_err(|e| describe(e, path))?;
    if !meta.is_file() {
        return Err(format!("{} no es un archivo", path.display()));
    }
    if meta.len() > MAX_BYTES {
        return Err("El archivo es demasiado grande para abrirlo como texto".into());
    }
    // La marca es de antes de leer: si cambia mientras tanto, se notará al guardar.
    let file = decode(&std::fs::read(path).map_err(|e| describe(e, path))?)?;
    Ok(FileText { stamp: stamp(&meta), ..file })
}

/// Marca de una versión del archivo (fecha de cambio y tamaño), para saber sin leerlo si
/// alguien lo ha tocado.
fn stamp(meta: &std::fs::Metadata) -> String {
    let nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    format!("{nanos}-{}", meta.len())
}

/// Error de `write` cuando el archivo ya no es el que se esperaba (lo espera la interfaz).
pub const CHANGED: &str = "changed";

/// Más grande que esto no se abre como imagen o PDF.
const MAX_MEDIA_BYTES: u64 = 200 * 1024 * 1024;

/// Bytes sin interpretar, para imágenes y PDF.
pub fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(path).map_err(|e| describe(e, path))?;
    if !meta.is_file() {
        return Err(format!("{} no es un archivo", path.display()));
    }
    if meta.len() > MAX_MEDIA_BYTES {
        return Err("El archivo es demasiado grande para abrirlo".into());
    }
    std::fs::read(path).map_err(|e| describe(e, path))
}

/// Guarda `text` con los finales de línea y el BOM indicados. Escribe en un archivo
/// temporal junto al destino y lo renombra, para no dejar el archivo a medias. Con
/// `expected`, solo si el archivo sigue siendo esa versión. Devuelve la marca de la nueva.
pub fn write(path: &Path, text: &str, eol: Eol, bom: bool, expected: Option<&str>) -> Result<String, String> {
    if let Some(expected) = expected {
        let now = std::fs::metadata(path).ok().map(|m| stamp(&m));
        if now.as_deref() != Some(expected) {
            return Err(CHANGED.into());
        }
    }
    let bytes = encode(text, eol, bom);
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".kuro-tmp");
    let tmp = std::path::PathBuf::from(tmp);
    std::fs::write(&tmp, &bytes).map_err(|e| describe(e, path))?;
    let written = std::fs::metadata(&tmp).map_err(|e| describe(e, path))?;
    // Otro programa (antivirus, indexador) puede tenerlo abierto un instante: se reintenta.
    let mut result = std::fs::rename(&tmp, path);
    for _ in 0..4 {
        match &result {
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                std::thread::sleep(std::time::Duration::from_millis(40));
                result = std::fs::rename(&tmp, path);
            }
            _ => break,
        }
    }
    result.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        describe(e, path)
    })?;
    Ok(stamp(&written))
}

fn describe(e: std::io::Error, path: &Path) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => format!("No existe {}", path.display()),
        std::io::ErrorKind::PermissionDenied => format!("Sin permiso para {}", path.display()),
        _ => e.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conserva_crlf() {
        let original = b"uno\r\ndos\r\ntres\r\n";
        let f = decode(original).unwrap();
        assert_eq!(f.text, "uno\ndos\ntres\n");
        assert_eq!(f.eol, Eol::Crlf);
        assert_eq!(encode(&f.text, f.eol, f.bom), original);
    }

    #[test]
    fn conserva_lf_y_sin_salto_final() {
        let original = b"uno\ndos";
        let f = decode(original).unwrap();
        assert_eq!(f.eol, Eol::Lf);
        assert_eq!(encode(&f.text, f.eol, f.bom), original);
    }

    #[test]
    fn conserva_bom_y_utf8() {
        let original = "\u{feff}añadir ñandú 😀\r\n".as_bytes();
        let f = decode(original).unwrap();
        assert!(f.bom);
        assert_eq!(f.text, "añadir ñandú 😀\n");
        assert_eq!(encode(&f.text, f.eol, f.bom), original);
    }

    #[test]
    fn rechaza_binarios_y_otras_codificaciones() {
        assert!(decode(&[0x89, b'P', 0, 0]).is_err());
        assert!(decode(&[b'a', 0xE9, b'b']).is_err()); // Latin-1
    }

    #[test]
    fn guardar_solo_cambia_lo_editado() {
        let dir = std::env::temp_dir().join(format!("kuro-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.md");
        std::fs::write(&path, "\u{feff}# Título\r\nlínea 2\r\nlínea 3\r\n").unwrap();
        let f = read(&path).unwrap();
        let editado = f.text.replace("línea 2", "línea DOS");
        write(&path, &editado, f.eol, f.bom, Some(&f.stamp)).unwrap();
        assert_eq!(
            std::fs::read(&path).unwrap(),
            "\u{feff}# Título\r\nlínea DOS\r\nlínea 3\r\n".as_bytes()
        );
        assert!(!dir.join("a.md.kuro-tmp").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn errores_legibles() {
        let e = read(Path::new(r"C:\no\existe\nada.md")).unwrap_err();
        assert!(e.starts_with("No existe"), "{e}");
    }

    #[test]
    fn no_pisa_lo_que_otro_escribio() {
        let dir = std::env::temp_dir().join(format!("kuro-files-marca-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.md");
        std::fs::write(&path, "uno\n").unwrap();
        let first = read(&path).unwrap().stamp;
        // La marca que da un guardado vale para el siguiente.
        let second = write(&path, "uno a\n", Eol::Lf, false, Some(&first)).unwrap();
        assert_eq!(read(&path).unwrap().stamp, second);
        let third = write(&path, "uno ab\n", Eol::Lf, false, Some(&second)).unwrap();
        // Otro programa lo cambia: no se toca, salvo que se guarde a propósito.
        std::fs::write(&path, "de otro programa\n").unwrap();
        assert_eq!(write(&path, "mío\n", Eol::Lf, false, Some(&third)), Err(CHANGED.into()));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "de otro programa\n");
        write(&path, "mío\n", Eol::Lf, false, None).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "mío\n");
        // Borrado: el guardado automático no lo resucita.
        std::fs::remove_file(&path).unwrap();
        assert_eq!(write(&path, "x", Eol::Lf, false, Some(&third)), Err(CHANGED.into()));
        assert!(!path.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
