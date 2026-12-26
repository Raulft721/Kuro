// Columna de números de RAW, con sus barritas. Con muchas líneas solo se pintan los números
// cercanos a lo que se ve: colocar cientos de miles costaba más que abrir el propio archivo.
import { paintGutterBars } from "./bars";
import type { LineMarks } from "./diff";
import { createRowMeter, gutterText, lineAtRow, rowStarts } from "./wrap";

const WHOLE = 1000; // hasta estas líneas se pintan todas
const MARGIN = 300; // filas de más por arriba y por abajo de lo que se ve

export function countLines(text: string): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

// Líneas (desde 0, la última excluida) que ocupan las filas de `row` a `row + rows`, más `margin`.
export function visibleLines(
  lines: number,
  starts: number[] | null,
  row: number,
  rows: number,
  margin: number,
): [number, number] {
  const at = (r: number) => Math.min(Math.max(starts ? lineAtRow(starts, r) : r, 0), lines - 1);
  return [at(row - margin), at(row + rows + margin) + 1];
}

export interface Gutter {
  // Pone al día los números si cambió el número de líneas (o siempre, con `force`).
  paint(force?: boolean): void;
  // Con el Markdown renderizado la columna no se ve: no se pinta hasta volver a RAW.
  setActive(on: boolean): void;
  setWrap(on: boolean): void;
  setMarks(marks: LineMarks | null): void;
  paintBars(): void;
  // Cambió la letra: hay que volver a medir.
  fontChanged(): void;
  // Píxeles desde arriba del texto en los que empieza la línea (desde 0), y al revés.
  lineTop(line: number): number;
  lineAt(top: number): number;
  // Baja la columna hasta donde está el editor.
  sync(): void;
  // Ancho con el que se midieron las líneas partidas.
  readonly width: number;
}

export function createGutter(gutter: HTMLElement, area: HTMLTextAreaElement, box: HTMLElement): Gutter {
  const meter = createRowMeter(area, box);
  // En su propio elemento: cambiar los números no quita las barritas, y el hueco de los que no se
  // pintan no agranda la columna.
  const holder = document.createElement("div");
  const numbers = document.createTextNode("");
  holder.append(numbers);
  gutter.append(holder);

  let active = false;
  let wrap = false;
  let marks: LineMarks | null = null;
  let lines = 0;
  let rows: number[] | null = null; // filas de cada línea, si están partidas
  let starts: number[] | null = null; // fila en la que empieza cada una
  let unmeasured = false; // no se pudo medir (pestaña escondida)
  let from = 0; // lo que está pintado
  let to = 0;
  let top = 0; // último scroll conocido: leerlo del DOM obliga a colocar todo el texto
  let width = 0;
  let height = 0;

  const lineHeight = () => (height ||= parseFloat(getComputedStyle(area).lineHeight) || 0);
  const paintBars = () => paintGutterBars(gutter, marks, lineHeight(), starts);

  const windowAt = (margin: number): [number, number] => {
    const lh = lineHeight();
    if (lines <= WHOLE || !lh) return [0, lines];
    // El alto de la ventana vale de tope sin tener que medir el editor.
    return visibleLines(lines, starts, Math.floor(top / lh), Math.ceil(window.innerHeight / lh), margin);
  };

  const draw = () => {
    [from, to] = windowAt(MARGIN);
    const text = gutterText(rows ? rows.slice(from, to) : new Array<number>(to - from).fill(1), from);
    if (text !== numbers.data) numbers.data = text;
    // Lo que no se pinta se deja en blanco, para que la columna mida lo mismo.
    const px = (n: number) => (n ? `${n * lineHeight()}px` : "");
    holder.style.paddingTop = px(starts?.[from] ?? from);
    holder.style.paddingBottom = px((starts?.[lines] ?? lines) - (starts?.[to] ?? to));
  };

  const sync = () => {
    if (!area.clientHeight) return; // escondida: su scroll no se puede leer (vale el último)
    top = area.scrollTop;
    const [a, b] = windowAt(0);
    if (a < from || b > to) draw();
    gutter.scrollTop = top;
  };

  const paint = (force = false) => {
    if (!active) return;
    const text = area.value;
    const n = countLines(text);
    if (n === lines && !force && !wrap) return;
    if (n !== lines) gutter.style.minWidth = `${String(n).length + 1}ch`;
    const before = rows;
    const changed = n !== lines;
    lines = n;
    rows = wrap ? meter.rows(text.split("\n")) : null;
    starts = rows && rowStarts(rows);
    unmeasured = wrap && !rows;
    if (wrap) width = area.clientWidth;
    if (!force && !changed && rows?.every((r, i) => r === before?.[i])) return;
    draw();
    paintBars();
    sync();
  };

  // La pestaña se abrió escondida: ahora ya se puede medir.
  const measure = () => {
    if (unmeasured) paint(true);
  };

  area.addEventListener("scroll", () => {
    if (active) sync();
  });

  return {
    paint,
    paintBars,
    sync,
    setActive(on) {
      active = on;
    },
    setWrap(on) {
      wrap = on;
      if (!on) rows = starts = null;
    },
    setMarks(m) {
      marks = m;
    },
    fontChanged() {
      height = 0;
    },
    lineTop(line) {
      measure();
      return (starts?.[line] ?? line) * lineHeight();
    },
    lineAt(y) {
      const row = lineHeight() ? Math.round(y / lineHeight()) : 0;
      return starts ? lineAtRow(starts, row) : row;
    },
    get width() {
      return width;
    },
  };
}
