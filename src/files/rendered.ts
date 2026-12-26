// Markdown renderizado por trozos: primero lo que cabe en la pantalla y el resto en los ratos
// libres, para que un documento grande se vea enseguida. El resultado final es el mismo.
import { markRendered } from "./bars";
import type { LineMarks } from "./diff";
import type { MarkdownChunks } from "./markdown";

const CHUNK = 16 * 1024; // letras por trozo

export interface RenderedView {
  // Pinta el principio de `text` y deja el resto en marcha.
  render(text: string): Promise<void>;
  // Pinta lo que falte hasta esa posición y baja a ella.
  scrollTo(top: number): void;
  // Pinta ya todo lo que falte (buscar, ir a una línea…). Devuelve si faltaba algo.
  finish(): boolean;
  cancel(): void;
}

// Marcas de las líneas anteriores a `end` (las demás aún no están pintadas).
export function marksBefore(marks: LineMarks, end: number): LineMarks {
  const cut = (set: Set<number>) => new Set([...set].filter((l) => l < end));
  return { added: cut(marks.added), changed: cut(marks.changed), deleted: cut(marks.deleted) };
}

export function createRendered(el: HTMLElement, marks: () => LineMarks | null): RenderedView {
  let pending: MarkdownChunks | null = null;
  let idle = 0;
  let turn = 0;

  const cancel = () => {
    turn++;
    cancelIdleCallback(idle);
    pending = null;
  };
  const append = (size: number) => {
    if (!pending) return;
    el.insertAdjacentHTML("beforeend", pending.next(size));
    if (!pending.done) return;
    pending = null;
    cancelIdleCallback(idle);
    if (marks()) markRendered(el, marks());
  };
  const later = () => {
    idle = requestIdleCallback(
      () => {
        append(CHUNK);
        if (pending) later();
      },
      { timeout: 100 },
    );
  };

  return {
    cancel,
    finish() {
      const missing = pending !== null;
      append(Infinity);
      return missing;
    },
    async render(text) {
      cancel();
      const mine = turn;
      const { markdownChunks } = await import("./markdown");
      if (mine !== turn) return; // ya se pidió otra cosa
      const chunks = markdownChunks(text);
      // Letra de 15 px: ninguna ocupa menos de unos 80 px² de pantalla.
      el.innerHTML = chunks.next(Math.max(CHUNK, (window.innerWidth * window.innerHeight) / 80));
      const m = marks();
      markRendered(el, m && !chunks.done ? marksBefore(m, chunks.line) : m);
      if (chunks.done) return;
      pending = chunks;
      later();
    },
    scrollTo(top) {
      for (let size = CHUNK; pending && el.scrollHeight < top + el.clientHeight; size *= 2) append(size);
      el.scrollTop = top;
    },
  };
}
