// Casillas del Markdown: cambia `[ ]` por `[x]` (o al revés) en una línea del texto.
// Devuelve la posición de la letra que cambia y la nueva, o null si ahí no hay casilla.
export function toggleTask(text: string, line: number): { at: number; mark: string } | null {
  const rows = text.split("\n");
  const m = /^((?:\s|>)*(?:(?:[-*+]|\d+[.)])\s+)+\[)([ xX])\]/.exec(rows[line] ?? "");
  if (!m) return null;
  const start = rows.slice(0, line).reduce((n, r) => n + r.length + 1, 0);
  return { at: start + m[1].length, mark: m[2] === " " ? "x" : " " };
}
