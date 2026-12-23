// Barra de pestañas tipo Chrome: número, título, cerrar, `+` y menú de shells.
// Arrastrar con el ratón (eventos de puntero; el arrastre HTML5 no va bien en Tauri).
import type { ClaudeState } from "../claude/state";
import { SHELL_NAMES, tabTitle, type ShellKind, type TabsModel } from "./model";

export interface TabBarActions {
  onSelect(id: number): void;
  onClose(id: number): void;
  onMove(id: number, to: number): void;
  onNew(shell: ShellKind | null): void; // null: la shell por defecto
  availableShells(): Promise<ShellKind[]>;
  claudeState?(id: number): ClaudeState;
  onGrid(): void;
  onEdit(id: number, anchor: HTMLElement): void; // clic derecho: nombre y color
  // La barra se acaba de repintar (algo cambió en las pestañas).
  onRender(): void;
}

// Píxeles que hay que mover el ratón para que un clic pase a ser arrastre.
const DRAG_THRESHOLD = 5;

export class TabBar {
  private els = new Map<number, HTMLElement>();
  private tabsBox = document.createElement("div");
  private menu: HTMLElement | null = null;
  private gridButton = button("tab-grid", "", "Cuadrícula (Ctrl+Shift+G)");

  constructor(
    root: HTMLElement,
    private model: TabsModel,
    private actions: TabBarActions,
  ) {
    this.tabsBox.className = "tabs";
    this.tabsBox.dataset.tauriDragRegion = "";
    const plus = button("tab-new", "+", "Nueva pestaña (Ctrl+T)");
    plus.onclick = () => actions.onNew(null);
    const more = button("tab-menu", "▾", "Elegir shell");
    more.onclick = (e) => {
      e.stopPropagation();
      void this.toggleMenu(more);
    };
    this.gridButton.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor"><path d="M.5.5h4v4h-4zM7.5.5h4v4h-4zM.5 7.5h4v4h-4zM7.5 7.5h4v4h-4z"/></svg>';
    this.gridButton.onclick = () => actions.onGrid();
    root.append(this.tabsBox, plus, more, this.gridButton);
    document.addEventListener("pointerdown", (e) => {
      if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeMenu();
    });
  }

  // Pone la barra al día con el modelo (crea, borra y reordena sin rehacerlo todo).
  render(): void {
    const live = new Set(this.model.tabs.map((t) => t.id));
    for (const [id, el] of this.els) {
      if (!live.has(id)) {
        el.remove();
        this.els.delete(id);
      }
    }
    this.model.tabs.forEach((tab, i) => {
      let el = this.els.get(tab.id);
      if (!el) {
        el = this.createTab(tab.id);
        this.els.set(tab.id, el);
      }
      el.classList.toggle("active", tab.id === this.model.activeId);
      el.querySelector(".num")!.textContent = String(i + 1);
      const title = tabTitle(tab);
      const t = el.querySelector(".title")!;
      if (t.textContent !== title) t.textContent = title;
      el.title = tab.file ?? tab.cwd ?? title;
      if (tab.color) el.style.setProperty("--tab-color", tab.color);
      else el.style.removeProperty("--tab-color");
      el.classList.toggle("colored", tab.color !== undefined);
      el.classList.toggle("dirty", tab.dirty === true);
      const cs = this.actions.claudeState?.(tab.id) ?? "none";
      if (el.dataset.claude !== cs) el.dataset.claude = cs;
      if (this.tabsBox.children[i] !== el) this.tabsBox.insertBefore(el, this.tabsBox.children[i] ?? null);
    });
    this.actions.onRender();
  }

  // El elemento de una pestaña (para colocar un menú debajo).
  tabElement(id: number): HTMLElement | undefined {
    return this.els.get(id);
  }

  setGrid(on: boolean): void {
    this.gridButton.classList.toggle("on", on);
  }

  private createTab(id: number): HTMLElement {
    const el = document.createElement("div");
    el.className = "tab";
    el.dataset.id = String(id);
    el.innerHTML = '<span class="num"></span><span class="claude"></span><span class="title"></span>';
    const close = button("close", "×", "Cerrar (Ctrl+W)");
    close.onpointerdown = (e) => e.stopPropagation();
    close.onclick = (e) => {
      e.stopPropagation();
      this.actions.onClose(id);
    };
    el.append(close);
    el.onpointerdown = (e) => this.startDrag(e, el, id);
    // La pestaña se elige en `pointerdown`; sin esto, el `mousedown` que llega después le quita
    // el teclado a la terminal y hay que pulsar dentro para escribir.
    el.onmousedown = (e) => e.preventDefault();
    el.oncontextmenu = (e) => {
      e.preventDefault();
      this.actions.onEdit(id, el);
    };
    // Clic con la rueda: cerrar.
    el.onauxclick = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        this.actions.onClose(id);
      }
    };
    return el;
  }

  // Clic = elegir la pestaña; moverse más de 5 px = arrastrarla (los números cambian al vuelo).
  private startDrag(e: PointerEvent, el: HTMLElement, id: number): void {
    if (e.button !== 0) return;
    this.closeMenu();
    const startX = e.clientX;
    const grab = e.clientX - el.getBoundingClientRect().left;
    let dragging = false;
    const box = this.tabsBox;
    this.actions.onSelect(id);
    el.setPointerCapture(e.pointerId);

    const move = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
        dragging = true;
        el.classList.add("dragging");
        // Desde aquí el ratón lo captura la barra: al cambiar de sitio, la pestaña sale un momento
        // del documento y perdería la captura (solo se movería con el ratón encima de la barra).
        box.setPointerCapture(e.pointerId);
      }
      // Posición según el centro de las demás pestañas.
      const others = this.model.tabs.filter((t) => t.id !== id).map((t) => this.els.get(t.id)!);
      const to = others.filter((o) => {
        const r = o.getBoundingClientRect();
        return r.left + r.width / 2 < ev.clientX - grab + el.offsetWidth / 2;
      }).length;
      if (to !== this.model.numberOf(id) - 1) {
        this.actions.onMove(id, to);
        this.render();
      }
      // La pestaña sigue al puntero desde donde está colocada ahora.
      el.style.transform = "";
      el.style.transform = `translateX(${ev.clientX - grab - el.getBoundingClientRect().left}px)`;
    };
    const end = () => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", end);
      box.removeEventListener("pointercancel", end);
      el.classList.remove("dragging");
      el.style.transform = "";
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
  }

  private async toggleMenu(anchor: HTMLElement): Promise<void> {
    if (this.menu) return this.closeMenu();
    const shells = await this.actions.availableShells();
    const menu = document.createElement("div");
    menu.className = "shell-menu";
    for (const kind of shells) {
      const item = button("", SHELL_NAMES[kind], "");
      item.onclick = () => {
        this.closeMenu();
        this.actions.onNew(kind);
      };
      menu.append(item);
    }
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(r.left, window.innerWidth - 160)}px`;
    menu.style.top = `${r.bottom + 2}px`;
    document.body.append(menu);
    this.menu = menu;
  }

  closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }
}

function button(cls: string, text: string, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  if (cls) b.className = cls;
  b.textContent = text;
  if (title) b.title = title;
  b.tabIndex = -1; // el teclado sigue en la terminal
  return b;
}
