// La caja de la paleta (`Ctrl+Shift+P`). Solo existe en el DOM mientras está abierta.
import { rank } from "./fuzzy";
import type { PaletteItem } from "./items";

export interface Palette {
  readonly isOpen: boolean;
  open(items: PaletteItem[]): void;
  close(): void;
}

export function createPalette(): Palette {
  let box: HTMLDivElement | null = null;
  let back: HTMLElement | null = null; // dónde estaba el teclado

  // `restore`: devolver el teclado a donde estaba (no si ya se ha ido a otro sitio).
  function close(restore = true): void {
    if (!box) return;
    const el = box;
    box = null;
    el.remove();
    if (restore) back?.focus();
    back = null;
  }

  function open(items: PaletteItem[]): void {
    close();
    back = document.activeElement as HTMLElement | null;
    const el = document.createElement("div");
    el.className = "palette";
    const input = document.createElement("input");
    input.placeholder = "Acción o pestaña";
    input.spellcheck = false;
    const list = document.createElement("div");
    list.className = "palette-list";
    el.append(input, list);

    let found: PaletteItem[] = [];
    let index = 0;

    const mark = () => {
      [...list.children].forEach((row, i) => row.classList.toggle("selected", i === index));
      list.children[index]?.scrollIntoView({ block: "nearest" });
    };
    const run = (item: PaletteItem | undefined) => {
      if (!item) return;
      close(); // primero: lo que se ejecute puede mover el teclado
      item.run();
    };
    const fill = () => {
      found = rank(items, input.value);
      index = 0;
      list.replaceChildren(
        ...found.map((item, i) => {
          const row = document.createElement("div");
          row.className = "palette-item";
          row.append(span("label", item.label), span("detail", item.detail ?? ""), span("shortcut", item.shortcut ?? ""));
          row.onclick = () => run(item);
          row.onpointermove = () => {
            if (index === i) return;
            index = i;
            mark();
          };
          return row;
        }),
      );
      if (found.length === 0) list.append(span("palette-empty", "Sin resultados"));
      else mark();
    };

    input.addEventListener("input", fill);
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = found.length;
        if (n > 0) index = (index + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
        mark();
      } else if (e.key === "Enter") {
        e.preventDefault();
        run(found[index]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Tab") e.preventDefault();
    });
    // Un clic dentro no le quita el teclado al campo; si se va fuera, la paleta se cierra.
    el.addEventListener("pointerdown", (e) => {
      if (e.target !== input) e.preventDefault();
    });
    input.addEventListener("blur", () => {
      // Al cambiar de ventana el campo sigue siendo el activo: entonces no se cierra.
      if (!box || document.activeElement === input) return;
      const previous = back;
      close(false);
      // Si el clic fue sobre algo que no coge el teclado, se devuelve a donde estaba.
      setTimeout(() => {
        if (document.activeElement === document.body) previous?.focus();
      });
    });

    box = el;
    document.body.append(el);
    fill();
    input.focus();
  }

  return {
    get isOpen() {
      return box !== null;
    },
    open,
    close: () => close(),
  };
}

function span(cls: string, text: string): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = text;
  return s;
}
