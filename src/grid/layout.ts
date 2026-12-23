// Reparto de la cuadrícula. Funciones puras para probarlas sin DOM.

export interface GridShape {
  cols: number;
  rows: number; // filas en total
  visibleRows: number; // filas que caben a la vez; las demás se ven desplazando
}

// 1 → 1×1, 2 → 1×2, 3-4 → 2×2, 5-6 → 2×3, 7-9 → 3×3; con más, 3 columnas y desplazamiento.
export function gridShape(count: number): GridShape {
  const n = Math.max(1, count);
  const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  return { cols, rows, visibleRows: Math.min(rows, 3) };
}

// Tamaño de cada columna (o fila) en tanto por uno.
export const evenSizes = (count: number): number[] => new Array<number>(count).fill(1 / count);

// ¿Vale lo guardado para `count` columnas? (viene del disco: puede ser cualquier cosa)
export function validSizes(value: unknown, count: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === count &&
    value.every((v) => typeof v === "number" && v >= 0.05) &&
    Math.abs(value.reduce((a: number, b: number) => a + b, 0) - 1) < 0.01
  );
}

// Dónde empieza cada una y, al final, dónde acaba la última.
export function edges(sizes: number[]): number[] {
  const out = [0];
  for (const s of sizes) out.push(out[out.length - 1] + s);
  return out;
}

const MIN_SIZE = 0.12;

// Mueve el borde entre `i` e `i + 1` hasta `to` (tanto por uno del total). Solo cambian esas dos.
export function moveEdge(sizes: number[], i: number, to: number): number[] {
  const e = edges(sizes);
  const at = Math.min(e[i + 2] - MIN_SIZE, Math.max(e[i] + MIN_SIZE, to));
  const out = [...sizes];
  out[i] = at - e[i];
  out[i + 1] = e[i + 2] - at;
  return out;
}
