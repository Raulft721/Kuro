//! Convierte a texto los bytes que salen de la PTY, que pueden cortar un
//! carácter UTF-8 entre dos lecturas.

#[derive(Default)]
pub struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    /// Añade bytes y devuelve el texto completo que ya se puede mostrar. Los bytes
    /// de un carácter a medias se guardan para la siguiente llamada; los inválidos
    /// se cambian por `�`.
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::with_capacity(self.pending.len());
        let mut rest: &[u8] = &self.pending;
        loop {
            match std::str::from_utf8(rest) {
                Ok(s) => {
                    out.push_str(s);
                    rest = &[];
                    break;
                }
                Err(e) => {
                    let (ok, tail) = rest.split_at(e.valid_up_to());
                    // SAFETY: from_utf8 ha validado `ok`.
                    out.push_str(unsafe { std::str::from_utf8_unchecked(ok) });
                    match e.error_len() {
                        Some(n) => {
                            out.push('\u{FFFD}');
                            rest = &tail[n..];
                        }
                        None => {
                            rest = tail;
                            break;
                        }
                    }
                }
            }
        }
        self.pending = rest.to_vec();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texto_normal() {
        let mut s = Utf8Stream::default();
        assert_eq!(s.push(b"hola"), "hola");
    }

    #[test]
    fn caracter_partido_entre_lecturas() {
        let mut s = Utf8Stream::default();
        let bytes = "año ✓".as_bytes();
        // Corta en medio de la "ñ" (2 bytes) y del "✓" (3 bytes).
        let mut out = s.push(&bytes[..2]);
        out += &s.push(&bytes[2..6]);
        out += &s.push(&bytes[6..]);
        assert_eq!(out, "año ✓");
    }

    #[test]
    fn bytes_invalidos() {
        let mut s = Utf8Stream::default();
        assert_eq!(s.push(b"a\xFFb"), "a\u{FFFD}b");
    }
}
