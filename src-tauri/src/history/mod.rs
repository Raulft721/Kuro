//! Lectura del archivo de historial de PSReadLine para las sugerencias en gris.
//! Se lee por trozos: la primera vez lo que hay y después solo lo añadido, así cada
//! prompt cuesta una consulta del tamaño del archivo y poco más.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Como mucho se lee esta cola del archivo (unas decenas de miles de comandos).
const MAX_READ: u64 = 4 * 1024 * 1024;

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    /// Líneas completas nuevas.
    pub text: String,
    /// Desde dónde seguir la próxima vez.
    pub offset: u64,
    /// El archivo se ha reescrito: lo leído antes ya no vale.
    pub reset: bool,
}

/// Lo añadido a `path` desde `offset`. Un archivo que no existe está vacío.
pub fn read(path: &Path, offset: u64) -> std::io::Result<Chunk> {
    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Chunk { text: String::new(), offset: 0, reset: offset > 0 });
        }
        Err(e) => return Err(e),
    };
    let len = file.metadata()?.len();
    let reset = len < offset;
    let mut from = if reset { 0 } else { offset };
    let skip = len - from > MAX_READ;
    if skip {
        from = len - MAX_READ;
    }
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(len - from).read_to_end(&mut bytes)?;

    // Solo líneas completas: lo que quede a medias se lee la próxima vez.
    let end = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    // Si se ha saltado el principio, la primera línea está cortada.
    let start = if skip {
        bytes[..end].iter().position(|&b| b == b'\n').map_or(end, |i| i + 1)
    } else {
        0
    };
    let body = &bytes[start..end];
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    Ok(Chunk {
        text: String::from_utf8_lossy(body).into_owned(),
        offset: from + end as u64,
        reset,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_solo_lo_nuevo_y_solo_lineas_completas() {
        let p = std::env::temp_dir().join(format!("kuro-hist-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&p);
        assert_eq!(read(&p, 0).unwrap(), Chunk { text: String::new(), offset: 0, reset: false });

        std::fs::write(&p, "\u{feff}uno\r\ndos\r\ntr").unwrap();
        let a = read(&p, 0).unwrap();
        assert_eq!(a.text, "uno\r\ndos\r\n");

        std::fs::write(&p, "\u{feff}uno\r\ndos\r\ntres\r\n").unwrap();
        let b = read(&p, a.offset).unwrap();
        assert_eq!((b.text.as_str(), b.reset), ("tres\r\n", false));
        assert_eq!(read(&p, b.offset).unwrap().text, "");

        // Reescrito más corto: se vuelve a leer entero.
        std::fs::write(&p, "x\n").unwrap();
        let c = read(&p, b.offset).unwrap();
        assert_eq!((c.text.as_str(), c.offset, c.reset), ("x\n", 2, true));
        std::fs::remove_file(&p).unwrap();
    }

    #[test]
    fn de_un_archivo_enorme_solo_la_cola_sin_lineas_cortadas() {
        let p = std::env::temp_dir().join(format!("kuro-hist-grande-{}.txt", std::process::id()));
        let line = "comando de prueba numero\n";
        std::fs::write(&p, line.repeat(MAX_READ as usize / line.len() + 100)).unwrap();
        let c = read(&p, 0).unwrap();
        assert!(c.text.len() as u64 <= MAX_READ);
        assert!(c.text.starts_with(line) && c.text.ends_with(line));
        assert_eq!(c.offset, std::fs::metadata(&p).unwrap().len());
        std::fs::remove_file(&p).unwrap();
    }
}
