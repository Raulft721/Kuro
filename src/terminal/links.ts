// Detección de URLs y rutas de archivo en una línea de la terminal. Lógica pura:
// el enganche con xterm está en `linkView.ts`.

export interface LinkMatch {
  start: number; // índice en la línea
  end: number; // uno pasado el último
  kind: "url" | "path";
  target: string; // la URL, o la ruta sin `:línea:columna`
  line: number | null;
  column: number | null;
}

// Tope de rutas por línea: cada una se comprueba en disco.
const MAX_PATHS = 20;

const URL_RE = /\bhttps?:\/\/[^\s"'<>`│|]+/gi;

// Ruta entre comillas (puede llevar espacios; solo si empieza como una ruta, para que dos
// apóstrofos de una frase no se traguen lo que hay en medio) o suelta, y detrás `:línea[:columna]` o
// `(línea[,columna])` (TypeScript y C#).
const PATH_RE =
  /(?:"((?:[A-Za-z]:[\\/]|\.{1,2}[\\/])[^"<>|*?:\r\n]*)"|'((?:[A-Za-z]:[\\/]|\.{1,2}[\\/])[^'<>|*?:\r\n]*)'|(?![@[]+[A-Za-z]:[\\/])((?:(?<![A-Za-z0-9])[A-Za-z]:(?=[\\/]))?[^\s"'`<>|*?:(){},;=│]+))(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\))?/g;

// Quita la puntuación del final y los paréntesis o corchetes que no se abrieron dentro.
function trimEnd(s: string): string {
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (;;) {
    const last = s[s.length - 1];
    if (last === undefined) return s;
    const open = pairs[last];
    const unbalanced = open !== undefined && s.split(last).length > s.split(open).length;
    if (/[.,;:!?]/.test(last) || unbalanced) s = s.slice(0, -1);
    else return s;
  }
}

// ¿Tiene pinta de ruta? Lleva barra o una extensión. Las de red (`\\equipo`) se dejan
// fuera: comprobar si existen al pasar el ratón saldría a la red sin pedirlo.
function looksLikePath(p: string): boolean {
  if (/^[\\/]{2}/.test(p) || p.length > 400) return false;
  if (/^[\\/.]+$/.test(p)) return false;
  return /[\\/]/.test(p) || /\.[A-Za-z0-9_]*[A-Za-z][A-Za-z0-9_]*$/.test(p);
}

export function findLinks(text: string): LinkMatch[] {
  const out: LinkMatch[] = [];
  // Las URLs primero; su sitio se tapa para que no salgan además como rutas.
  let rest = text;
  for (const m of text.matchAll(URL_RE)) {
    const url = trimEnd(m[0]);
    if (url.length <= url.indexOf("//") + 2) continue;
    out.push({ start: m.index, end: m.index + url.length, kind: "url", target: url, line: null, column: null });
    rest = rest.slice(0, m.index) + " ".repeat(url.length) + rest.slice(m.index + url.length);
  }

  let paths = 0;
  for (const m of rest.matchAll(PATH_RE)) {
    if (paths >= MAX_PATHS) break;
    const quoted = m[1] ?? m[2];
    let path = quoted ?? m[3];
    let start = m.index;
    const line = m[4] ?? m[6];
    const column = m[5] ?? m[7];
    let end = m.index + m[0].length;
    if (quoted === undefined) {
      // `@src/x.ts` (menciones de Claude) y `[texto` sin cerrar.
      while (/^[@[\]]/.test(path) && !/^\[[^\]]*\]/.test(path)) {
        path = path.slice(1);
        start++;
      }
      if (line === undefined) {
        const trimmed = trimEnd(path);
        end -= path.length - trimmed.length;
        path = trimmed;
      }
    }
    if (!looksLikePath(path)) continue;
    paths++;
    out.push({
      start,
      end,
      kind: "path",
      target: path,
      line: line === undefined ? null : Number(line),
      column: column === undefined ? null : Number(column),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}
