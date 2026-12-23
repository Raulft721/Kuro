//! Comando propio `fase`: la shell manda `ESC ] 7777 ; fase ; <carpeta> BEL` y aquí, antes
//! de que la salida llegue a la pantalla, esa secuencia se cambia por la línea de la fase.
//! Se hace en este punto (y no en la interfaz) para que la línea salga siempre antes del
//! prompt siguiente: la interfaz contesta de forma asíncrona y llegaría tarde.

use std::path::Path;

const START: &str = "\x1b]7777;fase;";
/// Si una secuencia empezada no termina en tantos bytes, se deja pasar tal cual.
const MAX_PENDING: usize = 4096;

#[derive(Default)]
pub struct FaseFilter {
    pending: String,
}

impl FaseFilter {
    /// Procesa un trozo de salida y devuelve lo que se muestra. Lo que podría ser el
    /// principio de una secuencia se guarda hasta tener el siguiente trozo.
    pub fn push(&mut self, chunk: String, line: impl Fn(&str) -> String) -> String {
        let mut data = std::mem::take(&mut self.pending);
        data.push_str(&chunk);
        if !data.contains('\x1b') {
            return data;
        }
        let mut out = String::with_capacity(data.len());
        let mut rest = data.as_str();
        loop {
            let Some(i) = rest.find(START) else {
                // ¿Termina con el principio de la secuencia?
                let keep = partial_start(rest);
                out.push_str(&rest[..rest.len() - keep]);
                self.pending = rest[rest.len() - keep..].to_string();
                return out;
            };
            out.push_str(&rest[..i]);
            let body = &rest[i + START.len()..];
            match find_end(body) {
                Some((end, len)) => {
                    out.push_str(&line(&body[..end]));
                    rest = &body[end + len..];
                }
                None if body.len() < MAX_PENDING => {
                    self.pending = rest[i..].to_string();
                    return out;
                }
                None => {
                    out.push_str(&rest[i..i + START.len()]);
                    rest = body;
                }
            }
        }
    }
}

/// Cuántos bytes del final de `s` son un principio (propio) de `START`.
fn partial_start(s: &str) -> usize {
    (1..START.len().min(s.len() + 1))
        .rev()
        .find(|&n| s.is_char_boundary(s.len() - n) && START.starts_with(&s[s.len() - n..]))
        .unwrap_or(0)
}

/// Fin de la secuencia: `BEL` o `ESC \`. Devuelve (posición, longitud del terminador).
fn find_end(body: &str) -> Option<(usize, usize)> {
    let bel = body.find('\x07');
    let st = body.find("\x1b\\");
    match (bel, st) {
        (Some(b), Some(s)) if s < b => Some((s, 2)),
        (Some(b), _) => Some((b, 1)),
        (None, Some(s)) => Some((s, 2)),
        (None, None) => None,
    }
}

/// La línea que sustituye a la secuencia (con salto de línea al final).
pub fn fase_line(cwd: &str) -> String {
    let text = match crate::phase::read(Path::new(cwd)) {
        Some(p) => format!("Fase {}/{} · {}", p.current, p.total, p.name),
        None => "No hay fases en esta carpeta".to_string(),
    };
    format!("{text}\r\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(cwd: &str) -> String {
        format!("<{cwd}>")
    }

    #[test]
    fn sin_secuencia_no_cambia_nada() {
        let mut x = FaseFilter::default();
        assert_eq!(x.push("hola \x1b[31mrojo\x1b[0m".into(), f), "hola \x1b[31mrojo\x1b[0m");
    }

    #[test]
    fn sustituye_con_bel_y_con_st() {
        let mut x = FaseFilter::default();
        assert_eq!(x.push("a\x1b]7777;fase;C:\\p\x07b".into(), f), "a<C:\\p>b");
        assert_eq!(x.push("a\x1b]7777;fase;C:\\p\x1b\\b".into(), f), "a<C:\\p>b");
    }

    #[test]
    fn secuencia_partida_entre_trozos() {
        let mut x = FaseFilter::default();
        let todo = "uno\x1b]7777;fase;C:\\p\x07dos";
        for corte in 1..todo.len() {
            if !todo.is_char_boundary(corte) {
                continue;
            }
            let mut x2 = FaseFilter::default();
            let a = x2.push(todo[..corte].to_string(), f);
            let b = x2.push(todo[corte..].to_string(), f);
            assert_eq!(a + &b, "uno<C:\\p>dos", "corte en {corte}");
        }
        assert_eq!(x.push(String::new(), f), "");
    }

    #[test]
    fn otras_secuencias_pasan() {
        let mut x = FaseFilter::default();
        assert_eq!(x.push("\x1b]7;file://x/C:/a\x07\x1b]133;A\x07".into(), f), "\x1b]7;file://x/C:/a\x07\x1b]133;A\x07");
        assert_eq!(x.push("\x1b".into(), f), ""); // podría ser el principio
        assert_eq!(x.push("[0m".into(), f), "\x1b[0m");
    }

    #[test]
    fn la_linea_lleva_fase_total_y_nombre() {
        let dir = std::env::temp_dir().join(format!("kuro-fase-{}", std::process::id()));
        let plan = dir.join("docs").join("plan");
        std::fs::create_dir_all(&plan).unwrap();
        std::fs::write(dir.join("PROGRESS.md"), "**Fase:** 02 🔄 en curso\n").unwrap();
        for (f, t) in [("00-indice", "# Índice"), ("01-uno", "# Fase 01: primera"), ("02-dos", "# Fase 02: pagos y facturas"), ("03-tres", "# Fase 03: otra")] {
            std::fs::write(plan.join(format!("{f}.md")), t).unwrap();
        }
        assert_eq!(
            fase_line(&dir.to_string_lossy()),
            "Fase 2/3 · pagos y facturas\r\n"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sin_fases_en_la_carpeta() {
        assert_eq!(fase_line(r"C:\esta\carpeta\no\existe"), "No hay fases en esta carpeta\r\n");
    }
}
