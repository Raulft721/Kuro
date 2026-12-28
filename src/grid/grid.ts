// Cuadrícula: coloca las pestañas a la vez, terminales y archivos, cada una con su cabecera.
// No mueve elementos del DOM: solo les pone posición y tamaño; cada terminal se redimensiona
// sola. Cualquiera se puede quitar de la vista sin cerrar su pestaña, los bordes se arrastran y las
// celdas se intercambian arrastrando la cabecera.
import type { ClaudeState } from "../claude/state";
import { tabTitle, type TabsModel } from "../tabs/model";
import { startCellDrag } from "./drag";
import { edges, evenSizes, gridShape, moveEdge, validSizes } from "./layout";

// Lo que va dentro de una celda (una terminal o un archivo).
export interface Cell {
  el: HTMLElement;
  show(): void;
  hide(): void;
  focus(): void;
  fit?(): void; // las terminales: ajustar columnas y filas al hueco
}

export interface GridOptions {
  host: HTMLElement;
  model: TabsModel;
  cell(id: number): Cell | undefined;
  claudeState(id: number): ClaudeState;
  // Se pulsó el botón de quitar la celda.
  onRemove(id: number): void;
  // Se pulsó su `✕`: cerrar la pestaña.
  onClose(id: number): void;
  // Se soltó una celda sobre otra: cambian de sitio.
  onSwap(from: number, to: number): void;
}

export interface Grid {
  readonly isOpen: boolean;
  open(): void;
  // Quita la cuadrícula y devuelve cada terminal al tamaño completo (quedan todas visibles:
  // quien llama esconde las que no tocan).
  close(): void;
  // Pone al día el reparto y las cabeceras.
  update(): void;
  // ¿Está esa pestaña en la cuadrícula? (se recuerda aunque esté cerrada)
  has(id: number): boolean;
  setShown(id: number, shown: boolean): void;
}

// Tamaños elegidos a mano, uno por cada forma de la cuadrícula ("2x2").
const STORE = "kuro-grid";

function loadSizes(shape: string, count: number): number[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORE) ?? "{}")[shape];
    if (validSizes(value, count)) return value;
  } catch {}
  return evenSizes(count);
}

function saveSizes(shape: string, sizes: number[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    localStorage.setItem(STORE, JSON.stringify({ ...all, [shape]: sizes }));
  } catch {}
}

export function createGrid({ host, model, cell, claudeState, onRemove, onClose, onSwap }: GridOptions): Grid {
  const heads = new Map<number, HTMLElement>();
  const removed = new Set<number>();
  const splits: HTMLElement[] = [];
  let open = false;

  function createHead(id: number): HTMLElement {
    const head = document.createElement("div");
    head.className = "grid-head";
    head.dataset.id = String(id);
    head.innerHTML = '<span class="num"></span><span class="claude"></span><span class="title"></span>';
    head.onpointerdown = (e) => startCellDrag(e, id, { host, heads, onClick: (id) => cell(id)?.focus(), onDrop: onSwap });
    head.onmousedown = (e) => e.preventDefault(); // el teclado sigue donde estaba
    head.append(
      headButton("remove", "–", "Quitar de la cuadrícula (la pestaña sigue abierta)", () => onRemove(id)),
      headButton("close", "✕", "Cerrar la pestaña", () => onClose(id)),
    );
    host.append(head);
    return head;
  }

  function headButton(cls: string, text: string, title: string, run: () => void): HTMLElement {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = text;
    b.title = title;
    b.tabIndex = -1;
    b.onpointerdown = (e) => e.stopPropagation(); // no empieza un arrastre
    b.onclick = run;
    return b;
  }

  // Bordes que se arrastran: uno entre cada dos columnas o filas. Doble clic: a partes iguales.
  function placeSplits(axis: "x" | "y", key: string, sizes: number[]): void {
    for (let i = 0; i < sizes.length - 1; i++) {
      const el = document.createElement("div");
      el.className = `grid-split ${axis}`;
      el.style[axis === "x" ? "left" : "top"] = `${edges(sizes)[i + 1] * 100}%`;
      const change = (next: number[]) => {
        saveSizes(key, next);
        place();
      };
      el.ondblclick = () => change(evenSizes(sizes.length));
      el.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // el teclado sigue donde estaba
        // Se coge sobre la cuadrícula: el borde se rehace en cada movimiento.
        host.setPointerCapture(e.pointerId);
        const r = host.getBoundingClientRect();
        const move = (m: PointerEvent) =>
          change(moveEdge(sizes, i, axis === "x" ? (m.clientX - r.left) / r.width : (m.clientY - r.top) / r.height));
        const end = () => {
          host.removeEventListener("pointermove", move);
          host.removeEventListener("lostpointercapture", end);
        };
        host.addEventListener("pointermove", move);
        host.addEventListener("lostpointercapture", end);
      };
      splits.push(el);
      host.append(el);
    }
  }

  function update(): void {
    if (!open) return;
    for (const id of removed) if (!model.tabs.some((t) => t.id === id)) removed.delete(id);
    const tabs = model.tabs.filter((t) => !removed.has(t.id) && cell(t.id));
    for (const [id, head] of heads) {
      if (!tabs.some((t) => t.id === id)) {
        head.remove();
        heads.delete(id);
      }
    }
    tabs.forEach((tab) => {
      let head = heads.get(tab.id);
      if (!head) heads.set(tab.id, (head = createHead(tab.id)));
      head.classList.toggle("active", tab.id === model.activeId);
      head.dataset.claude = claudeState(tab.id);
      head.querySelector(".num")!.textContent = String(model.numberOf(tab.id));
      head.querySelector(".title")!.textContent = tabTitle(tab);
      head.title = tab.file ?? tab.cwd ?? "";
      head.style.setProperty("--tab-color", tab.color ?? "var(--accent)");
    });
    order = tabs.map((t) => t.id);
    place();
  }

  // Pone cada celda en su sitio, en porcentajes del hueco: la ventana puede cambiar de tamaño.
  let order: number[] = [];
  function place(): void {
    const { cols, rows, visibleRows } = gridShape(order.length);
    const shape = `${cols}x${rows}`;
    const widths = loadSizes(`${shape} columnas`, cols);
    // Con desplazamiento, todas las filas miden lo mismo.
    const heights = rows > visibleRows ? new Array<number>(rows).fill(1 / visibleRows) : loadSizes(`${shape} filas`, rows);
    const [xs, ys] = [edges(widths), edges(heights)];
    order.forEach((id, i) => {
      const [c, r] = [i % cols, Math.floor(i / cols)];
      for (const node of [cell(id)!.el, heads.get(id)!]) {
        node.style.setProperty("--cell-left", `${xs[c] * 100}%`);
        node.style.setProperty("--cell-top", `${ys[r] * 100}%`);
        node.style.setProperty("--cell-width", `${widths[c] * 100}%`);
        node.style.setProperty("--cell-height", `${heights[r] * 100}%`);
      }
    });
    for (const s of splits.splice(0)) s.remove();
    if (cols > 1) placeSplits("x", `${shape} columnas`, widths);
    if (rows > 1 && rows <= visibleRows) placeSplits("y", `${shape} filas`, heights);
  }

  return {
    get isOpen() {
      return open;
    },
    open() {
      open = true;
      host.classList.add("grid");
      update();
    },
    close() {
      open = false;
      host.classList.remove("grid");
      host.scrollTop = 0;
      for (const head of heads.values()) head.remove();
      heads.clear();
      for (const s of splits.splice(0)) s.remove();
      for (const t of model.tabs) {
        const c = cell(t.id);
        // Todas vuelven ya al tamaño completo, también las que van a quedar escondidas.
        c?.show();
        c?.fit?.();
      }
    },
    update,
    has: (id) => !removed.has(id),
    setShown: (id, shown) => void (shown ? removed.delete(id) : removed.add(id)),
  };
}
