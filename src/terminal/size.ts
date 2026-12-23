// Tamaño de la terminal en celdas.
export interface TermSize {
  cols: number;
  rows: number;
}

// Decide si hay que avisar a la PTY de un cambio de tamaño.
// Se ignoran tamaños imposibles (la ventana minimizada da 0 o negativos)
// y los que no cambian, para no mandar redimensiones de más a ConPTY.
export function needsResize(prev: TermSize | null, next: TermSize): boolean {
  if (!Number.isInteger(next.cols) || !Number.isInteger(next.rows)) return false;
  if (next.cols < 2 || next.rows < 1) return false;
  if (prev === null) return true;
  return prev.cols !== next.cols || prev.rows !== next.rows;
}
