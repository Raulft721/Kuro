// Interpreta la salida de `git diff` de un archivo para pintarla. Sin DOM, para probarlo.

export interface DiffLine {
  kind: "hunk" | "add" | "del" | "same" | "note";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export const MAX_DIFF_LINES = 4000;

export function parseUnified(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inside = false;
  const rows = diff.split("\n");
  if (rows[rows.length - 1] === "") rows.pop();
  for (const raw of rows) {
    const row = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(row);
    if (hunk) {
      inside = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      out.push({ kind: "hunk", text: hunk[3].trim() });
    } else if (!inside) {
      if (/^Binary files /.test(row)) out.push({ kind: "note", text: "Archivo binario: no hay líneas que enseñar" });
      else if (/^rename from /.test(row)) out.push({ kind: "note", text: `Antes: ${row.slice(12)}` });
    } else if (row.startsWith("+")) out.push({ kind: "add", text: row.slice(1), newLine: newLine++ });
    else if (row.startsWith("-")) out.push({ kind: "del", text: row.slice(1), oldLine: oldLine++ });
    else if (row.startsWith("\\")) out.push({ kind: "note", text: "Sin salto de línea al final" });
    else out.push({ kind: "same", text: row.slice(1), oldLine: oldLine++, newLine: newLine++ });
    if (out.length >= MAX_DIFF_LINES) {
      out.push({ kind: "note", text: "Hay más cambios: no se enseñan todos" });
      break;
    }
  }
  return out;
}
