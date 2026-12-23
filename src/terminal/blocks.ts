// Lógica de los bloques (cada comando con su salida). Funciones puras para poder
// probarlas sin xterm: el dibujo está en `blockView.ts`.
import type { Mark } from "./marks";

export type BlockStatus = "ok" | "error" | "plain";

// Un bloque terminado. `P` es la posición (en la práctica, un marcador de xterm).
export interface RawBlock<P> {
  prompt: P; // fila del prompt (empieza el bloque)
  input: P; // fila donde empieza lo que escribió el usuario
  inputCol: number;
  exec: { pos: P; atLineStart: boolean } | null; // marca C; cmd no la manda
  end: { pos: P; atLineStart: boolean }; // donde saldrá el prompt siguiente
  exitCode: number | null;
  fullscreen: boolean; // un programa de pantalla completa estuvo activo
}

// Construye bloques a partir de la secuencia de marcas OSC 133.
export class BlockBuilder<P> {
  private prompt: P | null = null;
  private input: { pos: P; col: number } | null = null;
  private exec: { pos: P; atLineStart: boolean } | null = null;
  private fullscreen = false;

  // ¿Hay un comando ejecutándose (entre C y D)?
  get running(): boolean {
    return this.exec !== null;
  }

  // Un programa de pantalla completa se abrió mientras corría el comando.
  enterFullscreen(): void {
    if (this.exec) this.fullscreen = true;
  }

  // `pos` es la fila del cursor y `col` su columna en el momento de la marca.
  mark(m: Mark, pos: P, col: number): RawBlock<P> | null {
    switch (m.kind) {
      case "A":
        this.prompt = pos;
        this.input = null;
        this.exec = null;
        this.fullscreen = false;
        return null;
      case "B":
        this.input = { pos, col };
        return null;
      case "C":
        this.exec = { pos, atLineStart: col === 0 };
        return null;
      case "D": {
        const done =
          this.prompt !== null && this.input !== null
            ? {
                prompt: this.prompt,
                input: this.input.pos,
                inputCol: this.input.col,
                exec: this.exec,
                end: { pos, atLineStart: col === 0 },
                exitCode: m.exitCode,
                fullscreen: this.fullscreen,
              }
            : null;
        this.prompt = null;
        this.input = null;
        this.exec = null;
        this.fullscreen = false;
        return done;
      }
    }
  }
}

// Color del bloque: rojo si falló, verde si fue bien y sin color si no se sabe
// (cmd no da el código) o si hubo un programa de pantalla completa.
export function blockStatus(exitCode: number | null, fullscreen: boolean): BlockStatus {
  if (fullscreen || exitCode === null) return "plain";
  return exitCode === 0 ? "ok" : "error";
}

export interface Row {
  text: string;
  wrapped: boolean; // continúa la fila anterior (línea larga partida por el ancho)
}

// Dónde empieza el detalle de un error de PowerShell: `En línea:`, `En C:\x.ps1:3 Carácter:1`,
// `+ CategoryInfo`… (y sus versiones en inglés).
const POWERSHELL_DETAIL =
  /^\s*(En línea:|At line:|En \S.*:\d+ Carácter:\d+|At \S.*:\d+ char:\d+|\+\s+(CategoryInfo|FullyQualifiedErrorId))/;

const WARNING = /^\s*(WARNING|ADVERTENCIA):/i;

export function isWarningLine(text: string): boolean {
  return WARNING.test(text);
}

const blank = (r: Row) => r.text.trim() === "";

export interface Collapse {
  from: number; // primera fila oculta (índice dentro de la salida)
  to: number; // una pasada la última fila oculta
  lines: number; // filas con texto que se ocultan
}

// Qué parte de la salida de un error se oculta tras la primera línea útil.
// En PowerShell, el mensaje llega hasta `En línea:`; en lo demás, la primera línea
// (con sus filas de continuación). Devuelve null si no hay nada que ocultar.
export function collapseError(rows: Row[]): Collapse | null {
  const first = rows.findIndex((r) => !blank(r));
  if (first < 0) return null;
  let from = rows.findIndex((r, i) => i > first && POWERSHELL_DETAIL.test(r.text));
  if (from < 0) {
    from = first + 1;
    while (from < rows.length && rows[from].wrapped) from++;
  }
  let to = rows.length;
  while (to > from && blank(rows[to - 1])) to--;
  if (to <= from) return null;
  const lines = rows.slice(from, to).filter((r) => !blank(r)).length;
  return lines === 0 ? null : { from, to, lines };
}

// Bloque que contiene la fila `row` (los bloques van ordenados y sin solaparse).
export function blockAt<T extends { start: number; end: number }>(blocks: T[], row: number): T | null {
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = blocks[mid];
    if (row < b.start) hi = mid - 1;
    else if (row >= b.end) lo = mid + 1;
    else return b;
  }
  return null;
}

// Texto de la salida para copiarla: sin espacios finales ni filas vacías al final,
// y uniendo las filas que son continuación de una línea larga.
export function outputText(rows: Row[]): string {
  const lines: string[] = [];
  for (const r of rows) {
    const text = r.text.replace(/\s+$/, "");
    if (r.wrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}
