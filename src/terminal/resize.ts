// Cambia el tamaño de la terminal dejando la pantalla como la va a repintar ConPTY.
// Al ensanchar, las líneas partidas se juntan y sobran filas: xterm las rellena bajando filas
// del historial, pero ConPTY no conoce el historial y repinta desde la misma primera fila. Sin
// cuadrarlo, todo queda desplazado respecto a los marcadores de los bloques.
import type { Terminal } from "@xterm/xterm";

export function resizeLikeConpty(term: Terminal, cols: number, rows: number): void {
  const buf = term.buffer.active;
  if (cols <= term.cols || buf.type === "alternate") return term.resize(cols, rows);

  // Primera línea que empieza dentro de la pantalla. Si la de arriba viene partida desde el
  // historial, ConPTY solo tiene su final y lo pinta como una línea aparte (`tail`).
  let first = buf.baseY;
  let tail = "";
  while (first < buf.baseY + buf.cursorY && buf.getLine(first)?.isWrapped) {
    tail += buf.getLine(first)?.translateToString(true) ?? "";
    first++;
  }
  const above = first === buf.baseY ? 0 : Math.max(Math.ceil(tail.length / cols), 1);
  const marker = term.registerMarker(first - (buf.baseY + buf.cursorY));
  term.resize(cols, rows);
  const pulled = marker && !marker.isDisposed ? marker.line - above - buf.baseY : 0;
  marker?.dispose();
  if (pulled <= 0) return;

  // Devuelve al historial las filas que bajaron (saltos en la última fila) y deja el cursor
  // sobre el mismo texto.
  const y = Math.max(buf.cursorY - pulled, 0) + 1;
  term.write(`\x1b[${rows};1H${"\n".repeat(pulled)}\x1b[${y};${buf.cursorX + 1}H`);
}
