// Líneas largas partidas en RAW (`Alt+Z`): cuántas filas ocupa cada línea, para que los
// números y las barritas sigan junto a la suya. Un `textarea` no lo dice, así que las líneas
// que pueden partirse se miden en un elemento escondido con el mismo ancho y la misma letra.

// Fila en la que empieza cada línea (y, al final, el total), a partir de las que ocupa cada una.
export function rowStarts(rows: number[]): number[] {
  const starts = [0];
  for (const r of rows) starts.push(starts[starts.length - 1] + r);
  return starts;
}

// Texto de la columna de números: cada número (desde el de la línea `first`, que empieza en 0) y
// tantas filas vacías como ocupe de más su línea.
export function gutterText(rows: number[], first = 0): string {
  return rows.map((r, i) => `${first + i + 1}${"\n".repeat(r - 1)}`).join("\n");
}

// Línea que ocupa la fila `row`.
export function lineAtRow(starts: number[], row: number): number {
  let lo = 0;
  let hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= row) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(lo, 0);
}

// ¿Cabe seguro en una fila de `cols` letras? Solo se sabe sin medir con ASCII sin tabuladores
// (y letra de ancho fijo).
export const surelyFits = (line: string, cols: number): boolean => line.length <= cols && /^[ -~]*$/.test(line);

const MAX_CACHE = 20000;

export interface RowMeter {
  // Filas de cada línea; null si ahora no se puede medir (pestaña escondida).
  rows(lines: string[]): number[] | null;
}

export function createRowMeter(area: HTMLTextAreaElement, box: HTMLElement): RowMeter {
  const mirror = document.createElement("div");
  mirror.className = "fv-mirror";
  mirror.setAttribute("aria-hidden", "true");
  box.append(mirror);
  const cache = new Map<string, number>();
  let key = "";
  let cols = 0;

  const height = (el: Element) => el.getBoundingClientRect().height;
  const probe = (text: string) => {
    const span = document.createElement("span");
    span.style.whiteSpace = "pre";
    span.textContent = text;
    mirror.replaceChildren(span);
    return span.getBoundingClientRect().width;
  };

  return {
    rows(lines) {
      const style = getComputedStyle(area);
      const width = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const lh = parseFloat(style.lineHeight);
      if (!(width > 0) || !(lh > 0)) return null;
      const now = `${width}|${style.fontSize}|${style.fontFamily}`;
      if (now !== key || cache.size > MAX_CACHE) {
        key = now;
        cache.clear();
        mirror.style.width = `${width}px`;
        const wide = probe("W".repeat(50));
        const fixed = Math.abs(wide - probe("i".repeat(50))) < 0.5;
        cols = fixed ? Math.floor((width / wide) * 50) : 0;
      }
      const missing = [...new Set(lines.filter((l) => !surelyFits(l, cols) && !cache.has(l)))];
      if (missing.length) {
        mirror.replaceChildren(
          ...missing.map((l) => {
            const el = document.createElement("div");
            el.textContent = l || " ";
            return el;
          }),
        );
        missing.forEach((l, i) => cache.set(l, Math.max(1, Math.round(height(mirror.children[i]) / lh))));
      }
      mirror.replaceChildren();
      return lines.map((l) => cache.get(l) ?? 1);
    },
  };
}
