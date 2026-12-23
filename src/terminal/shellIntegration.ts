// Recoge las marcas de la integración de shell en xterm.js.
// Los bloques se dibujan en `blockView.ts` a partir de `onMark`.
import type { IMarker, Terminal } from "@xterm/xterm";
import { joinCommand, parseOsc133, parseOsc7, type Mark } from "./marks";

export interface CommandResult {
  command: string;
  exitCode: number | null; // null: no se sabe (cmd)
  cwd: string | null;
}

// Texto del comando escrito desde la marca `marker` y la columna `col`.
export function readCommandText(term: Terminal, marker: IMarker, col: number): string {
  if (marker.isDisposed) return "";
  const buf = term.buffer.active;
  const lines = [];
  for (let y = marker.line; y < buf.length && lines.length < 50; y++) {
    const line = buf.getLine(y);
    if (!line) break;
    lines.push({ text: line.translateToString(true), wrapped: line.isWrapped });
  }
  return joinCommand(lines, col);
}

export function attachShellIntegration(
  term: Terminal,
  onCommand: (r: CommandResult) => void,
  onCwd?: (cwd: string) => void,
  // Se llama con cada marca OSC 133 antes de procesarla (el cursor está donde la marca).
  onMark?: (mark: Mark) => void,
  // Se llama con el texto del comando en cuanto se ejecuta (en cmd, que no manda C, al acabar).
  onStart?: (command: string) => void,
): void {
  let cwd: string | null = null;
  let input: { marker: IMarker; col: number } | null = null;
  let command: string | null = null;

  // Lee el comando escrito desde la marca B.
  const readCommand = (): string => (input ? readCommandText(term, input.marker, input.col) : "");

  term.parser.registerOscHandler(133, (data) => {
    const mark = parseOsc133(data);
    if (!mark) return false;
    onMark?.(mark);
    switch (mark.kind) {
      case "B":
        input?.marker.dispose();
        input = { marker: term.registerMarker(0), col: term.buffer.active.cursorX };
        command = null;
        break;
      case "C":
        command = readCommand();
        onStart?.(command);
        break;
      case "D":
        // cmd no manda C: el comando se lee aquí.
        if (command === null) {
          command = readCommand();
          onStart?.(command);
        }
        if (input && command) onCommand({ command, exitCode: mark.exitCode, cwd });
        input?.marker.dispose();
        input = null;
        command = null;
        break;
    }
    return true;
  });

  term.parser.registerOscHandler(7, (data) => {
    const next = parseOsc7(data);
    if (next) {
      cwd = next;
      onCwd?.(next);
    }
    return true;
  });
}
