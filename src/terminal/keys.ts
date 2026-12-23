// Atajos de edición y zoom de la terminal. Funciones puras para probarlas sin DOM.

interface KeyLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export type ZoomAction = 1 | -1 | "reset";

// `Ctrl+=` / `Ctrl++` acercan, `Ctrl+-` aleja y `Ctrl+0` vuelve al tamaño normal.
// Se mira `key` además de `code`: en teclados españoles el `+` no está donde la `=` inglesa.
export function zoomAction(e: KeyLike): ZoomAction | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") return 1;
  if (e.key === "-" || e.code === "NumpadSubtract") return -1;
  if (e.code === "Digit0" || e.code === "Numpad0") return "reset";
  return null;
}

// ¿Esta pulsación copia la selección? `Ctrl+C` solo con selección; si no, interrumpe.
// `Ctrl+Shift+C` copia siempre que haya selección.
export function isCopy(e: KeyLike, hasSelection: boolean): boolean {
  return e.ctrlKey && !e.altKey && !e.metaKey && e.code === "KeyC" && hasSelection;
}

// `Ctrl+V` y `Ctrl+Shift+V` pegan.
export function isPaste(e: KeyLike): boolean {
  return e.ctrlKey && !e.altKey && !e.metaKey && e.code === "KeyV";
}

// `Ctrl+F` abre la búsqueda.
export function isFind(e: KeyLike): boolean {
  return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.code === "KeyF";
}

// ¿Merece aviso pegar este texto? Con más de una línea, la shell ejecutaría las primeras.
export function pasteNeedsWarning(text: string): boolean {
  return /\r|\n/.test(text.replace(/(\r\n|\r|\n)+$/, ""));
}

// Cuántas líneas tiene el texto pegado (sin contar saltos finales).
export function pasteLines(text: string): number {
  return text.replace(/(\r\n|\r|\n)+$/, "").split(/\r\n|\r|\n/).length;
}
