// Arrastrar una celda por su cabecera para intercambiarla con otra. Con eventos de puntero:
// en Windows, Tauri se queda con el arrastre de HTML5.
const DRAG_THRESHOLD = 5;

export interface CellDragOptions {
  host: HTMLElement;
  heads: ReadonlyMap<number, HTMLElement>; // cada cabecera ocupa su celda entera
  onClick(id: number): void; // se soltó sin arrastrar
  onDrop(from: number, to: number): void;
}

export function startCellDrag(e: PointerEvent, id: number, { host, heads, onClick, onDrop }: CellDragOptions): void {
  if (e.button !== 0) return;
  const [startX, startY] = [e.clientX, e.clientY];
  let dragging = false;
  let target: number | null = null;
  // El ratón se coge sobre la cuadrícula, no sobre la cabecera: llega también encima de un PDF.
  host.setPointerCapture(e.pointerId);

  const inside = (el: HTMLElement, x: number, y: number) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  };
  const setTarget = (next: number | null) => {
    if (next === target) return;
    if (target !== null) heads.get(target)?.classList.remove("drop");
    if (next !== null) heads.get(next)?.classList.add("drop");
    target = next;
  };
  const move = (m: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(m.clientX - startX, m.clientY - startY) < DRAG_THRESHOLD) return;
      dragging = true;
      host.classList.add("moving");
      heads.get(id)?.classList.add("dragging");
    }
    const over = inside(host, m.clientX, m.clientY)
      ? [...heads].find(([, head]) => inside(head, m.clientX, m.clientY))?.[0]
      : undefined;
    setTarget(over === undefined || over === id ? null : over);
  };
  const finish = () => {
    host.removeEventListener("pointermove", move);
    host.removeEventListener("pointerup", up);
    host.removeEventListener("lostpointercapture", finish);
    host.classList.remove("moving");
    heads.get(id)?.classList.remove("dragging");
    setTarget(null);
  };
  const up = () => {
    const to = target;
    finish();
    // Alguna de las dos pudo cerrarse mientras se arrastraba.
    if (!heads.has(id)) return;
    if (!dragging) onClick(id);
    else if (to !== null && heads.has(to)) onDrop(id, to);
  };
  host.addEventListener("pointermove", move);
  host.addEventListener("pointerup", up);
  host.addEventListener("lostpointercapture", finish); // soltado sin `pointerup`: se cancela
}
