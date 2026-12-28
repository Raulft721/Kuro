// Barritas de cambios al estilo VS Code, en RAW (junto a los números de línea) y en
// renderizado (junto a cada bloque). Los cálculos de qué bloque lleva cada barra no
// dependen del DOM para poder probarlos.
import type { LineMarks } from "./diff";

export interface Block {
  start: number; // primera línea de origen
  end: number; // última excluida
  kids: Block[];
}

// Bloque más interno que contiene la línea (los hermanos van ordenados y sin solaparse).
export function innermost<T extends Block>(blocks: T[], line: number): T | null {
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = blocks[mid];
    if (line < b.start) hi = mid - 1;
    else if (line >= b.end) lo = mid + 1;
    else return (innermost(b.kids as T[], line) as T | null) ?? b;
  }
  return null;
}

// Bloque que lleva la marca de "aquí se borró algo" (justo antes de la línea `p`): el
// que contiene esa línea o, si cae entre bloques, el siguiente; null si no hay ninguno
// después (entonces la marca va al final del último).
export function blockForDeletion<T extends Block>(blocks: T[], p: number): T | null {
  const next = blocks.find((b) => b.end > p);
  if (!next) return null;
  if (next.start <= p) return blockForDeletion(next.kids as T[], p) ?? next;
  return next;
}

// ---- DOM ----

interface Node extends Block {
  el: HTMLElement;
  kids: Node[];
}

const CLASSES = ["chg-added", "chg-changed", "chg-del", "chg-del-end"];

// Árbol de bloques a partir de los `data-l` del renderizado (en orden de documento).
function buildTree(root: HTMLElement): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-l]")) {
    const m = /^(\d+)-(\d+)$/.exec(el.dataset.l ?? "");
    if (!m) continue;
    const node: Node = { el, start: +m[1], end: +m[2], kids: [] };
    while (stack.length && !stack[stack.length - 1].el.contains(el)) stack.pop();
    (stack.length ? stack[stack.length - 1].kids : roots).push(node);
    stack.push(node);
  }
  return roots;
}

// Pone (o quita) las barritas en el Markdown renderizado.
export function markRendered(root: HTMLElement, marks: LineMarks | null): void {
  for (const el of root.querySelectorAll(".chg-added, .chg-changed, .chg-del, .chg-del-end")) {
    el.classList.remove(...CLASSES);
  }
  if (!marks) return;
  const tree = buildTree(root);
  if (!tree.length) return;
  const mark = (block: HTMLElement, cls: string) => {
    // En una fila, la barra (`::before`) contaría como una celda más y correría las demás
    // a la derecha; y la tabla recorta la suya. Va dentro de la primera celda.
    const el = (block.matches("table, thead, tbody, tr") && block.querySelector<HTMLElement>("th, td")) || block;
    el.classList.add(cls);
    el.style.setProperty("--chg-in", `${indent(el, root)}px`);
  };
  const kind = new Map<HTMLElement, "chg-added" | "chg-changed">();
  const put = (line: number, cls: "chg-added" | "chg-changed") => {
    const b = innermost(tree, line);
    if (!b) return;
    // "Cambiado" gana a "nuevo" si el mismo bloque tiene de las dos.
    if (cls === "chg-changed" || !kind.has(b.el)) kind.set(b.el, cls);
  };
  for (const l of marks.added) put(l, "chg-added");
  for (const l of marks.changed) put(l, "chg-changed");
  for (const [el, cls] of kind) mark(el, cls);
  for (const p of marks.deleted) {
    const b = blockForDeletion(tree, p);
    if (b) mark(b.el, "chg-del");
    else mark(lastLeaf(tree)!.el, "chg-del-end");
  }
}

// Cuánto está metido hacia dentro un bloque (listas, citas) respecto al margen del documento:
// las barras van todas en ese margen, para no tapar los números ni las viñetas. Se suma el
// estilo, y no se mide, porque la pestaña puede estar escondida.
function indent(el: HTMLElement, root: HTMLElement): number {
  let sum = 0;
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    const s = getComputedStyle(p);
    for (const v of [s.paddingLeft, s.marginLeft, s.borderLeftWidth]) sum += parseFloat(v) || 0;
  }
  return sum;
}

// El bloque renderizado que contiene la línea (desde 0) o, si cae entre bloques, el
// siguiente; null si no hay ninguno.
export function blockElement(root: HTMLElement, line: number): HTMLElement | null {
  const tree = buildTree(root);
  return (blockForDeletion(tree, line) ?? lastLeaf(tree))?.el ?? null;
}

function lastLeaf(nodes: Node[]): Node | null {
  const last = nodes[nodes.length - 1];
  if (!last) return null;
  return lastLeaf(last.kids) ?? last;
}

// Barritas de RAW dentro de la columna de números (que ya tiene `position: relative`).
// Solo se crea un elemento por trozo de líneas seguidas. `starts` dice en qué fila empieza
// cada línea cuando las largas están partidas.
export function paintGutterBars(gutter: HTMLElement, marks: LineMarks | null, lineHeight: number, starts: number[] | null = null): void {
  for (const el of gutter.querySelectorAll(".fv-bar")) el.remove();
  if (!marks || !lineHeight) return;
  const row = (line: number) => starts?.[line] ?? line;
  const add = (cls: string, from: number, count: number) => {
    const el = document.createElement("span");
    el.className = `fv-bar ${cls}`;
    el.style.top = `${row(from) * lineHeight}px`;
    el.style.height = `${(row(from + count) - row(from)) * lineHeight}px`;
    gutter.append(el);
  };
  const runs = (set: Set<number>, cls: string) => {
    const lines = [...set].sort((a, b) => a - b);
    for (let i = 0; i < lines.length; ) {
      let j = i;
      while (j + 1 < lines.length && lines[j + 1] === lines[j] + 1) j++;
      add(cls, lines[i], j - i + 1);
      i = j + 1;
    }
  };
  runs(marks.added, "bar-added");
  runs(marks.changed, "bar-changed");
  for (const p of marks.deleted) {
    const el = document.createElement("span");
    el.className = "fv-bar bar-del";
    el.style.top = `${row(p) * lineHeight}px`;
    gutter.append(el);
  }
}
