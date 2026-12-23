//! Comando de "Arrancar" de un proyecto: lo lee del `CLAUDE.md` de la carpeta, sin gastar tokens.
//! Lo usan el comando `probar` y el botón ▶ Probar de la barra de Claude.

use std::path::Path;

/// Comando de arrancar de la carpeta `dir`; `None` si no hay `CLAUDE.md` o no trae uno.
pub fn read(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("CLAUDE.md")).ok()?;
    parse(&text)
}

/// Lógica pura. Dentro de la sección `## Comandos`, la primera línea que empieza por
/// `- Arrancar`; el comando es el primer texto entre comillas invertidas de esa línea.
fn parse(text: &str) -> Option<String> {
    let mut in_section = false;
    for line in text.lines() {
        if line.starts_with("## ") || line.trim_end() == "##" {
            in_section = line.trim_end().trim_start_matches('#').trim() == "Comandos";
            continue;
        }
        if in_section && line.trim_start().starts_with("- Arrancar") {
            // Solo vale la primera línea de "Arrancar": si no trae comillas, no hay comando.
            let rest = &line[line.find('`')? + 1..];
            let cmd = rest[..rest.find('`')?].trim();
            return (!cmd.is_empty()).then(|| cmd.to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn juego_da_godot() {
        let t = "# Juego\n\n## Comandos\n- Arrancar: `tools/godot.ps1 --path game`\n- Tests: `x`\n";
        assert_eq!(parse(t).as_deref(), Some("tools/godot.ps1 --path game"));
    }

    #[test]
    fn sin_seccion_comandos() {
        assert_eq!(parse("# X\n- Arrancar: `npm start`\n"), None);
        assert_eq!(parse("## Otra\n- Arrancar: `npm start`\n"), None);
    }

    #[test]
    fn varias_lineas_arrancar_vale_la_primera() {
        let t = "## Comandos\n- Arrancar en desarrollo: `npm run dev`\n- Arrancar en producción: `npm start`\n";
        assert_eq!(parse(t).as_deref(), Some("npm run dev"));
    }

    #[test]
    fn sin_comillas_no_hay_comando() {
        assert_eq!(parse("## Comandos\n- Arrancar: npm run dev\n- Arrancar: `npm start`\n"), None);
        assert_eq!(parse("## Comandos\n- Arrancar: ``\n"), None);
    }

    #[test]
    fn la_seccion_termina_en_el_siguiente_titulo() {
        let t = "## Comandos\n- Tests: `x`\n## Notas\n- Arrancar: `nope`\n";
        assert_eq!(parse(t), None);
    }

    #[test]
    fn titulo_con_mas_texto_no_vale() {
        assert_eq!(parse("## Comandos útiles\n- Arrancar: `a`\n"), None);
        assert_eq!(parse("### Comandos\n- Arrancar: `a`\n"), None);
    }

    #[test]
    fn lee_el_claude_md_de_la_carpeta() {
        let dir = std::env::temp_dir().join(format!("kuro-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read(&dir), None);
        std::fs::write(dir.join("CLAUDE.md"), "## Comandos\r\n- Arrancar: `npm run tauri dev`\r\n").unwrap();
        assert_eq!(read(&dir).as_deref(), Some("npm run tauri dev"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
