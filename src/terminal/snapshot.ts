// Últimas líneas de una terminal como texto con colores, para volver a enseñarlas al reabrir
// la pestaña (`Ctrl+Shift+T`). Solo se usa al cerrarla: no gasta nada mientras está abierta.
import type { IBuffer, IBufferCell, Terminal } from "@xterm/xterm";

const MAX_LINES = 200;

// Código SGR con el aspecto de una celda ("0": el normal).
function style(cell: IBufferCell): string {
  const out = ["0"];
  if (cell.isBold()) out.push("1");
  if (cell.isDim()) out.push("2");
  if (cell.isItalic()) out.push("3");
  if (cell.isUnderline()) out.push("4");
  if (cell.isInverse()) out.push("7");
  if (cell.isStrikethrough()) out.push("9");
  const color = (base: number, value: number, rgb: boolean, palette: boolean) => {
    if (rgb) out.push(`${base};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`);
    else if (palette) out.push(`${base};5;${value}`);
  };
  color(38, cell.getFgColor(), cell.isFgRGB(), cell.isFgPalette());
  color(48, cell.getBgColor(), cell.isBgRGB(), cell.isBgPalette());
  return out.join(";");
}

function readLines(buffer: IBuffer, max: number): string[] {
  let last = buffer.length - 1;
  while (last >= 0 && !buffer.getLine(last)?.translateToString(true)) last--;
  let from = Math.max(0, last - max + 1);
  // Sin empezar a media línea partida.
  while (from <= last && from > 0 && buffer.getLine(from)?.isWrapped) from++;
  const lines: string[] = [];
  const cell = buffer.getNullCell();
  for (let y = from; y <= last; y++) {
    const line = buffer.getLine(y)!;
    const continues = buffer.getLine(y + 1)?.isWrapped === true;
    // Lo vacío del final no se copia (salvo en una línea que sigue en la siguiente).
    const width = continues ? line.length : line.translateToString(true).length;
    let text = "";
    let current = "0";
    // `width` cuenta letras y no celdas: con letras anchas hay que llegar más lejos.
    for (let x = 0, seen = 0; x < line.length && seen < width; x++) {
      const c = line.getCell(x, cell);
      if (!c || c.getWidth() === 0) continue;
      const s = style(c);
      if (s !== current) text += `\x1b[${(current = s)}m`;
      const chars = c.getChars() || " ";
      text += chars;
      seen += chars.length;
    }
    if (current !== "0") text += "\x1b[0m";
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}

// Texto listo para que lo escriba la shell nueva, o undefined si no había nada.
export function snapshot(term: Terminal, max = MAX_LINES): string | undefined {
  const { normal, alternate, active } = term.buffer;
  const lines = readLines(normal, max);
  // Un programa a pantalla completa: lo suyo va lo último, que es lo que se estaba viendo.
  if (active.type === "alternate") lines.push(...readLines(alternate, max));
  if (!lines.length) return undefined;
  return `${lines.slice(-max).join("\r\n")}\r\n\x1b[90m── hasta aquí, lo de antes de cerrar la pestaña ──\x1b[0m\r\n\r\n`;
}
