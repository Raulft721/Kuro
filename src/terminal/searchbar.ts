// Barra de búsqueda (Ctrl+F) de la pestaña activa, terminal o archivo. Una sola barra para todas las pestañas.

export interface Searchable {
  find(text: string, backwards: boolean): boolean;
  clearFind(): void;
  focus(): void;
}

export class SearchBar {
  private el: HTMLDivElement;
  private input: HTMLInputElement;
  private status: HTMLSpanElement;
  private last: Searchable | undefined; // donde se buscó la última vez
  private target: (() => Searchable | undefined) | null = null;

  constructor(parent: HTMLElement, getActive: () => Searchable | undefined) {
    this.target = getActive;
    this.el = document.createElement("div");
    this.el.className = "searchbar hidden";
    this.input = document.createElement("input");
    this.input.placeholder = "Buscar";
    this.input.spellcheck = false;
    this.status = document.createElement("span");
    this.status.className = "status";
    const prev = this.button("↑", "Anterior (Shift+Enter)", () => this.go(true));
    const next = this.button("↓", "Siguiente (Enter)", () => this.go(false));
    const close = this.button("✕", "Cerrar (Esc)", () => this.close());
    this.el.append(this.input, this.status, prev, next, close);
    parent.append(this.el);

    this.input.addEventListener("input", () => this.go(false));
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.go(e.shiftKey);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
      e.stopPropagation(); // que no llegue a la terminal ni a los atajos de pestañas de letras
    });
  }

  get isOpen(): boolean {
    return !this.el.classList.contains("hidden");
  }

  open(): void {
    this.el.classList.remove("hidden");
    this.input.focus();
    this.input.select();
    if (this.input.value) this.go(false);
  }

  close(): void {
    this.el.classList.add("hidden");
    this.target?.()?.clearFind();
    this.status.textContent = "";
    this.target?.()?.focus();
  }

  // Al cambiar de pestaña se vuelve a buscar en la nueva (o se limpia).
  refresh(): void {
    if (this.last && this.last !== this.target?.()) this.last.clearFind();
    this.last = undefined;
    if (this.isOpen && this.input.value) this.go(false);
    else this.status.textContent = "";
  }

  private go(backwards: boolean): void {
    const t = this.target?.();
    if (!t) return;
    const text = this.input.value;
    this.last = t;
    const found = t.find(text, backwards);
    this.status.textContent = text && !found ? "Sin resultados" : "";
  }

  private button(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.tabIndex = -1;
    b.onclick = onClick;
    return b;
  }
}
