// `Ctrl+F` en los archivos de `ver`. En renderizado se pintan todas las coincidencias (API de
// resaltado del navegador, sin tocar el HTML); en RAW, un `textarea` no deja pintar dentro, así
// que se pone encima una marca con el texto de esa línea en transparente.

export interface Match {
  start: number;
  end: number;
}

const MAX_MATCHES = 5000;

// Coincidencias sin distinguir mayúsculas, tal cual (no es una expresión regular).
export function findMatches(text: string, query: string): Match[] {
  if (!query) return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const out: Match[] = [];
  for (const m of text.matchAll(re)) {
    out.push({ start: m.index, end: m.index + m[0].length });
    if (out.length >= MAX_MATCHES) break;
  }
  return out;
}

// La siguiente (o anterior) a `from`, dando la vuelta. `stay`: vale la que empieza justo ahí
// (mientras se sigue escribiendo lo que se busca).
export function pickMatch(matches: Match[], from: number, backwards: boolean, stay: boolean): Match | null {
  if (!matches.length) return null;
  if (backwards) return matches.filter((m) => m.start < from).pop() ?? matches[matches.length - 1];
  return matches.find((m) => (stay ? m.start >= from : m.start > from)) ?? matches[0];
}

export interface FileFinder {
  find(query: string, backwards: boolean): boolean;
  clear(): void;
}

export interface FindTarget {
  isRaw(): boolean;
  rendered: HTMLElement;
  area: HTMLTextAreaElement;
  box: HTMLElement; // contiene el editor y la marca
  // Píxeles desde arriba del texto en los que empieza la línea.
  lineTop(line: number): number;
}

export function createFinder(t: FindTarget): FileFinder {
  let at = 0;
  let last = "";
  let mark: HTMLElement | null = null;
  let place = () => {};
  t.area.addEventListener("scroll", () => place());

  const removeMark = () => {
    mark?.remove();
    mark = null;
    place = () => {};
  };

  function showRaw(m: Match): void {
    removeMark();
    const text = t.area.value;
    const lineStart = text.lastIndexOf("\n", m.start - 1) + 1;
    const next = text.indexOf("\n", m.end);
    const line = text.slice(0, lineStart).split("\n").length - 1;
    const layer = document.createElement("div");
    layer.className = "fv-find";
    const copy = document.createElement("div");
    const hit = document.createElement("mark");
    hit.textContent = text.slice(m.start, m.end);
    copy.append(text.slice(lineStart, m.start), hit, text.slice(m.end, next < 0 ? undefined : next));
    layer.append(copy);
    t.box.append(layer);
    mark = layer;
    const top = t.lineTop(line);
    place = () => {
      layer.style.left = `${t.area.offsetLeft}px`;
      layer.style.width = `${t.area.clientWidth}px`;
      layer.style.height = `${t.area.clientHeight}px`;
      copy.style.transform = `translate(${-t.area.scrollLeft}px, ${top - t.area.scrollTop}px)`;
    };
    place();
    // La marca a la vista: en alto, centrada; en ancho, solo si no se ve.
    const view = layer.getBoundingClientRect();
    const r = hit.getBoundingClientRect();
    if (r.top < view.top || r.bottom > view.bottom) t.area.scrollTop += r.top - view.top - view.height / 2;
    if (r.left < view.left || r.right > view.right) t.area.scrollLeft += r.left - view.left - view.width / 3;
    place();
    t.area.setSelectionRange(m.start, m.end); // al cerrar la búsqueda, el cursor queda ahí
  }

  // Rangos del documento que ocupan las coincidencias de su texto (pueden ir de un nodo a otro).
  function ranges(matches: Match[], nodes: Text[]): Range[] {
    const out: Range[] = [];
    let n = 0;
    let base = 0; // posición en la que empieza el nodo `n`
    for (const m of matches) {
      while (base + nodes[n].length <= m.start) base += nodes[n++].length;
      const range = document.createRange();
      range.setStart(nodes[n], m.start - base);
      let k = n;
      let b = base;
      while (b + nodes[k].length < m.end) b += nodes[k++].length;
      range.setEnd(nodes[k], m.end - b);
      out.push(range);
    }
    return out;
  }

  function clear(): void {
    removeMark();
    CSS.highlights.delete("kuro-find");
    CSS.highlights.delete("kuro-find-now");
  }

  return {
    find(query, backwards) {
      clear();
      const stay = query !== last;
      last = query;
      if (t.isRaw()) {
        const m = pickMatch(findMatches(t.area.value, query), at, backwards, stay);
        if (!m) return false;
        at = m.start;
        showRaw(m);
        return true;
      }
      const walker = document.createTreeWalker(t.rendered, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      while (walker.nextNode()) if ((walker.currentNode as Text).length) nodes.push(walker.currentNode as Text);
      const matches = findMatches(nodes.map((x) => x.data).join(""), query);
      const m = pickMatch(matches, at, backwards, stay);
      if (!m) return false;
      at = m.start;
      const all = ranges(matches, nodes);
      const now = all[matches.indexOf(m)];
      CSS.highlights.set("kuro-find", new Highlight(...all));
      CSS.highlights.set("kuro-find-now", new Highlight(now));
      const view = t.rendered.getBoundingClientRect();
      const r = now.getBoundingClientRect();
      if (r.top < view.top || r.bottom > view.bottom) t.rendered.scrollTop += r.top - view.top - view.height / 2;
      return true;
    },
    clear() {
      clear();
      last = "";
    },
  };
}
