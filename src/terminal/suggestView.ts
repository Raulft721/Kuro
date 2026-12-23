// La sugerencia en gris sobre xterm: lee lo escrito desde la marca B hasta el
// cursor, dibuja el resto detrás y lo manda a la shell si se acepta. No escribe nada en
// la terminal por su cuenta. La lógica pura está en `suggest.ts`.
import { invoke } from "@tauri-apps/api/core";
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import type { Mark } from "./marks";
import { classifyInput, suggest, type SuggestFs, type Suggestion } from "./suggest";
import { historyEntries } from "./history";
import type { ShellKind } from "../tabs/model";

const tauriFs: SuggestFs = {
  complete: (dir, prefix, dirsOnly) => invoke("path_complete", { dir, prefix, dirsOnly }),
  kind: (path) => invoke("path_kind", { path }),
};

export interface Suggester {
  onMark(mark: Mark): void;
  onCwd(cwd: string): void;
  // Todo lo que xterm manda a la shell.
  onInput(data: string): void;
  // Acepta la sugerencia visible; false si no hay (la tecla sigue su camino).
  accept(): boolean;
  // Lo escrito en el prompt, o null si no se sabe con seguridad.
  typed(): string | null;
  dispose(): void;
}

export function attachSuggest(term: Terminal, container: HTMLElement, shell: ShellKind): Suggester {
  let input: { marker: IMarker; col: number } | null = null; // donde empieza lo escrito
  let cwd: string | null = null;
  let muted = true; // solo se sugiere justo después de escribir
  let pending = false; // se ha tecleado y la shell aún no lo ha pintado
  let shown: { line: string; suggestion: Suggestion; marker: IMarker; deco: IDecoration } | null = null;
  let asked = ""; // línea y posición ya calculadas
  let turn = 0; // descarta respuestas viejas
  let queued = false;

  const cursorKey = (line: string) =>
    `${term.buffer.active.baseY + term.buffer.active.cursorY}:${term.buffer.active.cursorX}:${line}`;

  // Lo escrito en la línea, o null si no se sabe con seguridad: fuera del prompt, en un
  // programa de pantalla completa, con varias líneas o con el cursor en medio.
  const readLine = (): string | null => {
    const buf = term.buffer.active;
    if (!input || input.marker.isDisposed || buf.type === "alternate") return null;
    const last = buf.baseY + buf.cursorY;
    if (last < input.marker.line) return null;
    let text = "";
    for (let y = input.marker.line; y <= last; y++) {
      const row = buf.getLine(y);
      if (!row || (y > input.marker.line && !row.isWrapped)) return null;
      text += row.translateToString(false, y === input.marker.line ? input.col : 0, y === last ? buf.cursorX : undefined);
    }
    // Detrás del cursor solo puede haber espacios (los que deja la shell al borrar).
    if (buf.getLine(last)?.translateToString(true, buf.cursorX).trim()) return null;
    const next = buf.getLine(last + 1);
    if (next?.isWrapped && next.translateToString(true).trim()) return null;
    return text;
  };

  const hide = () => {
    shown?.deco.dispose();
    shown?.marker.dispose();
    shown = null;
  };
  const clear = () => {
    hide();
    asked = "";
    turn++;
  };

  const draw = (line: string, suggestion: Suggestion) => {
    const x = term.buffer.active.cursorX;
    const room = term.cols - x;
    let chars = Array.from(suggestion.ghost);
    // Si no cabe en la fila, se corta y se avisa de que hay más.
    if (chars.length > room) chars = [...chars.slice(0, room - 1), "…"];
    if (room <= 0 || chars.length === 0) return;
    const marker = term.registerMarker(0);
    if (!marker) return;
    const deco = term.registerDecoration({ marker, x, width: chars.length, layer: "top" });
    if (!deco) return marker.dispose();
    deco.onRender((el) => {
      el.classList.add("kuro-suggest");
      const screen = container.querySelector<HTMLElement>(".xterm-screen");
      if (!screen) return;
      const w = screen.offsetWidth / term.cols;
      el.style.width = `${chars.length * w}px`;
      el.style.font = `${term.options.fontSize}px ${term.options.fontFamily}`;
      el.style.lineHeight = `${screen.offsetHeight / term.rows}px`;
      el.style.color = term.options.theme?.brightBlack ?? "#6b7884";
      // Una celda por carácter para que caiga justo en la rejilla de la terminal.
      el.replaceChildren(
        ...chars.map((c) => {
          const cell = document.createElement("span");
          cell.textContent = c;
          cell.style.width = `${w}px`;
          return cell;
        }),
      );
    });
    shown = { line, suggestion, marker, deco };
  };

  const update = () => {
    queued = false;
    pending = false;
    const line = muted ? null : readLine();
    if (line === null) return clear();
    const key = cursorKey(line);
    if (key === asked) return;
    clear();
    asked = key;
    const mine = turn;
    suggest(line, { shell, cwd, history: historyEntries() }, tauriFs)
      .then((s) => {
        if (s && mine === turn && !pending && readLine() === line) draw(line, s);
      })
      .catch((e) => console.warn("[kuro] sugerencia", e));
  };
  // Se recalcula cuando la shell pinta, antes de que xterm dibuje ese frame: así el gris
  // sale a la vez que lo escrito.
  const schedule = () => {
    if (queued || !input) return;
    queued = true;
    queueMicrotask(update);
  };
  const subs = [term.onWriteParsed(schedule), term.onResize(clear), term.buffer.onBufferChange(clear)];

  const forget = () => {
    input?.marker.dispose();
    input = null;
    clear();
  };

  return {
    onMark(mark) {
      if (term.buffer.active.type === "alternate") return;
      forget();
      if (mark.kind !== "B") return;
      const marker = term.registerMarker(0);
      if (marker) input = { marker, col: term.buffer.active.cursorX };
      muted = true;
    },
    onCwd(next) {
      cwd = next;
    },
    onInput(data) {
      switch (classifyInput(data)) {
        case "type":
          muted = false;
          pending = true;
          break;
        case "enter":
          forget();
          break;
        case "mute":
          muted = true;
          clear();
          break;
      }
    },
    accept() {
      if (!shown || muted || pending || readLine() !== shown.line) return false;
      const { erase, insert } = shown.suggestion;
      clear();
      // `\x7f` borra un carácter, como la tecla Retroceso.
      term.input("\x7f".repeat(erase) + insert, true);
      return true;
    },
    typed() {
      return pending ? null : readLine();
    },
    dispose() {
      for (const s of subs) s.dispose();
      forget();
    },
  };
}
