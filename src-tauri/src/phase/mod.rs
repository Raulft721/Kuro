//! Fase actual de un proyecto, leyendo `PROGRESS.md` y `docs/plan/` (sin gastar tokens).

use std::path::Path;

use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Phase {
    /// Posición de la fase actual entre todas (1 = la primera). Las fases con letra
    /// (`04b`) forman parte de su número: no suman ni aquí ni en `total`.
    pub current: u32,
    pub total: u32,
    pub name: String,
    /// Nombre de su archivo en `docs/plan/`.
    pub file: String,
}

/// Un archivo de fase de `docs/plan/`.
struct Plan {
    /// `04b`
    key: String,
    file: String,
    text: String,
}

/// Fase de la carpeta `dir`; `None` si no hay `PROGRESS.md` o no se entiende.
pub fn read(dir: &Path) -> Option<Phase> {
    let progress = std::fs::read_to_string(dir.join("PROGRESS.md")).ok()?;
    let mut plans: Vec<Plan> = Vec::new();
    for entry in std::fs::read_dir(dir.join("docs").join("plan")).ok()?.flatten() {
        let file = entry.file_name().to_string_lossy().into_owned();
        let Some(key) = plan_key(&file) else { continue };
        let text = std::fs::read_to_string(entry.path()).unwrap_or_default();
        plans.push(Plan { key, file, text });
    }
    plans.sort_by(|a, b| a.key.cmp(&b.key));
    parse(&progress, &plans)
}

/// `04b-algo.md` → `04b`; el `00` (índice) y lo que no sea de fase → `None`.
fn plan_key(file: &str) -> Option<String> {
    let stem = file.strip_suffix(".md")?;
    let key = stem.split('-').next()?;
    let digits = key.chars().take_while(char::is_ascii_digit).count();
    let rest = &key[digits..];
    if digits == 0 || rest.len() > 1 || !rest.chars().all(|c| c.is_ascii_lowercase()) {
        return None;
    }
    (key[..digits].parse::<u32>().ok()? != 0).then(|| key.to_string())
}

/// Nombre de la fase: lo que sigue a `:` en el título `# Fase NN: nombre`.
fn title_name(content: &str) -> String {
    let first = content.lines().find(|l| l.starts_with('#')).unwrap_or("");
    let t = first.trim_start_matches('#').trim();
    match t.split_once(':') {
        Some((_, name)) => name.trim().to_string(),
        None => t.to_string(),
    }
}

/// Lógica pura: `progress` es el texto de `PROGRESS.md`; `plans` ya va ordenado.
fn parse(progress: &str, plans: &[Plan]) -> Option<Phase> {
    let line = progress.lines().find(|l| l.trim_start().starts_with("**Fase:**"))?;
    let rest = line.trim_start().trim_start_matches("**Fase:**").trim();
    let token: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
    let digits = token.chars().take_while(char::is_ascii_digit).count();
    if digits == 0 {
        return None;
    }
    let num: u32 = token[..digits].parse().ok()?;
    let suffix = &token[digits..];
    // Dos dígitos como mínimo, como en los nombres de archivo (`4` → `04`).
    let key = format!("{num:02}{suffix}");
    let mut idx = plans.iter().position(|p| p.key == key)?;
    if rest.contains('✅') {
        // Fase hecha: la actual es la siguiente (si era la última, se queda en ella).
        idx = (idx + 1).min(plans.len() - 1);
    }
    Some(Phase {
        current: count_numbers(&plans[..=idx]),
        total: count_numbers(plans),
        name: title_name(&plans[idx].text),
        file: plans[idx].file.clone(),
    })
}

/// Cuántos números de fase distintos hay (`04` y `04b` son el mismo); `plans` va ordenado.
fn count_numbers(plans: &[Plan]) -> u32 {
    let mut numbers: Vec<&str> =
        plans.iter().map(|p| p.key.trim_end_matches(|c: char| c.is_ascii_lowercase())).collect();
    numbers.dedup();
    numbers.len() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plans() -> Vec<Plan> {
        ["01", "02", "04", "04b", "05"]
            .iter()
            .map(|k| Plan {
                key: k.to_string(),
                file: format!("{k}-x.md"),
                text: format!("# Fase {k}: nombre {k}\n\ncuerpo"),
            })
            .collect()
    }

    #[test]
    fn fase_en_curso() {
        let p = parse("# Estado\n\n**Fase:** 04 ⏳ (pagos)\n", &plans()).unwrap();
        assert_eq!(p, Phase { current: 3, total: 4, name: "nombre 04".into(), file: "04-x.md".into() });
    }

    #[test]
    fn fase_hecha_pasa_a_la_siguiente_y_los_sufijos_no_suman() {
        let p = parse("**Fase:** 04 ✅ cerrada\n", &plans()).unwrap();
        assert_eq!(p, Phase { current: 3, total: 4, name: "nombre 04b".into(), file: "04b-x.md".into() });
        let p = parse("**Fase:** 04b ✅\n", &plans()).unwrap();
        assert_eq!((p.current, p.name.as_str()), (4, "nombre 05"));
    }

    #[test]
    fn ultima_fase_hecha_se_queda() {
        let p = parse("**Fase:** 05 ✅\n", &plans()).unwrap();
        assert_eq!((p.current, p.total), (4, 4));
    }

    #[test]
    fn no_se_entiende() {
        assert_eq!(parse("sin fase", &plans()), None);
        assert_eq!(parse("**Fase:** nueve\n", &plans()), None);
        assert_eq!(parse("**Fase:** 99\n", &plans()), None);
    }

    #[test]
    fn claves_de_archivo() {
        assert_eq!(plan_key("04b-algo.md").as_deref(), Some("04b"));
        assert_eq!(plan_key("00-indice.md"), None);
        assert_eq!(plan_key("notas.md"), None);
        assert_eq!(plan_key("05-x.txt"), None);
    }

    #[test]
    fn lee_de_disco_y_sin_progress() {
        let d = std::env::temp_dir().join(format!("kuro-phase-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("docs/plan")).unwrap();
        assert_eq!(read(&d), None);
        std::fs::write(d.join("PROGRESS.md"), "**Fase:** 02 ⏳\n").unwrap();
        for (f, t) in [("00-indice.md", "# Índice"), ("01-a.md", "# Fase 01: uno"), ("02-b.md", "# Fase 02: dos")] {
            std::fs::write(d.join("docs/plan").join(f), t).unwrap();
        }
        assert_eq!(read(&d), Some(Phase { current: 2, total: 2, name: "dos".into(), file: "02-b.md".into() }));
        let _ = std::fs::remove_dir_all(&d);
    }
}
