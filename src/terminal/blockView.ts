// Dibuja los bloques sobre xterm con decoraciones, sin tocar la salida:
// separador, barra de color, comando en rojo, avisos en amarillo, máscara con
// "Ver detalles" y botones al pasar el ratón. La lógica pura está en `blocks.ts`.
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import {
  BlockBuilder,
  blockAt,
  blockStatus,
  collapseError,
  isWarningLine,
  outputText,
  type BlockStatus,
  type Collapse,
  type RawBlock,
  type Row,
} from "./blocks";
import type { Mark } from "./marks";
import { readCommandText } from "./shellIntegration";

const ERROR_COLOR = "#f0657d";
const WARNING_COLOR = "#f2b84b";
const MAX_WARNING_DECORATIONS = 300;

interface Block {
  command: string;
  status: BlockStatus;
  prompt: IMarker; // empieza el bloque
  input: IMarker;
  inputCol: number;
  out: IMarker; // empieza la salida
  endMarker: IMarker; // donde saldrá el prompt siguiente
  endAtLineStart: boolean;
  maskMarker: IMarker | null; // primera fila tapada
  maskTail: number; // filas vacías del final que no se tapan
  collapse: Collapse | null;
  fix: string | null; // el comando corregido, si no existía y hay uno parecido
  expanded: boolean;
  // Decoraciones vivas: solo existen mientras el bloque está cerca de lo que se ve.
  decorations: IDecoration[];
  mask: HTMLElement | null;
  readonly start: number; // fila de inicio (para buscar por fila)
  readonly end: number; // una pasada la última fila
}

// "¿Quisiste decir…?": quién sabe qué comando no existía y cómo se ejecuta el bueno.
export interface Fixes {
  // Se llama al cerrar cada bloque; `failed` dice si acabó en error.
  find(command: string, failed: boolean): { command: string; name: string } | null;
  run(command: string): void;
}

export interface BlockView {
  onMark(mark: Mark): void;
  // La corrección del último comando ejecutado, si la tiene (para `Tab`).
  lastFix(): string | null;
  // Recalcula lo que depende del tema (el color de fondo de la máscara).
  refreshTheme(): void;
  dispose(): void;
}

export function attachBlocks(
  term: Terminal,
  container: HTMLElement,
  background: () => string,
  fixes: Fixes,
): BlockView {
  const builder = new BlockBuilder<IMarker>();
  const blocks: Block[] = [];
  let cycle: IMarker[] = []; // marcadores de la vuelta de prompt en curso
  let altActive = false;
  let lastFix: string | null = null;
  const fixNames = new WeakMap<Block, string>(); // el nombre que se propone, para el aviso

  const screen = () => container.querySelector<HTMLElement>(".xterm-screen");
  // El tamaño lo escribe xterm en el estilo. No se mide (`offsetWidth`): esto se pide por cada
  // bloque en cada redibujado, y medir obligaba a recolocar la página entera cada vez.
  const cell = () => {
    const s = screen()?.style;
    return { w: (parseFloat(s?.width ?? "") || 0) / term.cols, h: (parseFloat(s?.height ?? "") || 0) / term.rows };
  };
  const refreshTheme = () => container.style.setProperty("--kuro-bg", background());
  refreshTheme();

  const rowsOf = (from: number, to: number): Row[] => {
    const buf = term.buffer.active;
    const out: Row[] = [];
    for (let y = Math.max(from, 0); y < Math.min(to, buf.length); y++) {
      const line = buf.getLine(y);
      if (!line) break;
      out.push({ text: line.translateToString(true), wrapped: line.isWrapped });
    }
    return out;
  };

  // Marcador en una fila absoluta del búfer (el cursor está en `cursorAbs`).
  const markerAt = (row: number): IMarker | undefined => {
    const buf = term.buffer.active;
    return term.registerMarker(row - (buf.baseY + buf.cursorY));
  };

  const dropCycle = () => {
    for (const m of cycle) m.dispose();
    cycle = [];
  };

  const endOf = (b: Block) =>
    b.endMarker.isDisposed ? b.prompt.line + 1 : b.endMarker.line + (b.endAtLineStart ? 0 : 1);

  const build = (raw: RawBlock<IMarker>): void => {
    const buf = term.buffer.active;
    const prompt = raw.prompt;
    const command = readCommandText(term, raw.input, raw.inputCol);
    if (!command || prompt.isDisposed || raw.input.isDisposed) return dropCycle();

    const endRow = raw.end.pos.line + (raw.end.atLineStart ? 0 : 1);
    // Salida: tras la marca C; en cmd (sin C), tras las filas del comando escrito.
    let outStart: number;
    if (raw.exec && !raw.exec.pos.isDisposed) {
      outStart = raw.exec.pos.line + (raw.exec.atLineStart ? 0 : 1);
    } else {
      let y = raw.input.line + 1;
      while (y < buf.length && buf.getLine(y)?.isWrapped) y++;
      outStart = y;
    }
    outStart = Math.min(outStart, endRow);
    const status = blockStatus(raw.exitCode, raw.fullscreen);
    const collapse = status === "error" ? collapseError(rowsOf(outStart, endRow)) : null;
    const out = markerAt(outStart);
    const maskMarker = collapse ? (markerAt(outStart + collapse.from) ?? null) : null;
    if (!out) return dropCycle();
    raw.exec?.pos.dispose();
    const fix = fixes.find(command, status === "error");

    const block: Block = {
      command,
      status,
      prompt,
      input: raw.input,
      inputCol: raw.inputCol,
      out,
      endMarker: raw.end.pos,
      endAtLineStart: raw.end.atLineStart,
      maskMarker,
      maskTail: collapse ? endRow - (outStart + collapse.to) : 0,
      collapse: maskMarker ? collapse : null,
      fix: fix?.command ?? null,
      expanded: false,
      decorations: [],
      mask: null,
      get start() {
        return prompt.line;
      },
      get end() {
        return endOf(this);
      },
    };
    // Al salir del historial el primer marcador, se va el bloque entero.
    prompt.onDispose(() => {
      const i = blocks.indexOf(block);
      if (i >= 0) blocks.splice(i, 1);
      if (hover === block) hideToolbar();
      release(block);
      live.delete(block);
      for (const m of [block.input, block.out, block.endMarker, block.maskMarker]) m?.dispose();
    });
    if (fix) fixNames.set(block, fix.name);
    lastFix = block.fix;
    blocks.push(block);
    cycle = [];
    scheduleSync();
  };

  // --- Decoraciones: solo para los bloques que se ven (o están cerca) ----------------
  // Un elemento del DOM por bloque, mil bloques seguidos, costaba más de 100 MB.
  const live = new Set<Block>();

  const setExpanded = (b: Block, v: boolean) => {
    b.expanded = v;
    if (b.mask) b.mask.style.display = v ? "none" : "";
    if (hover === b) showToolbar(b);
  };

  const release = (b: Block) => {
    for (const d of b.decorations) d.dispose();
    b.decorations = [];
    b.mask = null;
  };

  const activate = (b: Block) => {
    if (b.decorations.length > 0 || b.prompt.isDisposed) return;
    const add = (d: IDecoration | undefined): IDecoration | undefined => {
      if (d) b.decorations.push(d);
      return d;
    };

    // Separador y barra de color: una decoración que cubre todo el bloque.
    const body = add(
      term.registerDecoration({ marker: b.prompt, x: 0, width: term.cols, height: Math.max(endOf(b) - b.prompt.line, 1), layer: "bottom" }),
    );
    body?.onRender((el) => {
      el.classList.add("kuro-block", `kuro-${b.status}`);
      const c = cell();
      el.style.height = `${Math.max(endOf(b) - b.prompt.line, 1) * c.h}px`;
      el.style.width = `${term.cols * c.w}px`;
    });
    if (!body) return;

    // Comando en rojo cuando falló (solo su primera fila).
    if (b.status === "error" && !b.input.isDisposed) {
      const width = Math.min(b.command.length, term.cols - b.inputCol);
      if (width > 0) add(term.registerDecoration({ marker: b.input, x: b.inputCol, width, foregroundColor: ERROR_COLOR }));
    }

    // Líneas de aviso en amarillo (también las filas que continúan la línea).
    const first = b.out.line;
    const last = b.maskMarker && !b.maskMarker.isDisposed ? b.maskMarker.line : endOf(b);
    const rows = rowsOf(first, last);
    let warnings = 0;
    let inWarning = false;
    for (let i = 0; i < rows.length && warnings < MAX_WARNING_DECORATIONS; i++) {
      if (!rows[i].wrapped) inWarning = isWarningLine(rows[i].text);
      const width = Math.min(rows[i].text.trimEnd().length, term.cols);
      if (!inWarning || width === 0) continue;
      const m = markerAt(first + i);
      if (!m) continue;
      const d = add(term.registerDecoration({ marker: m, x: 0, width, foregroundColor: WARNING_COLOR }));
      if (d) d.onDispose(() => m.dispose()); // el marcador vive lo que la decoración
      else m.dispose();
      warnings++;
    }

    // Máscara del error: tapa lo que sobra tras la primera línea útil.
    const { maskMarker, collapse } = b;
    if (maskMarker && !maskMarker.isDisposed && collapse) {
      const deco = add(
        term.registerDecoration({ marker: maskMarker, x: 0, width: term.cols, height: collapse.to - collapse.from, layer: "top" }),
      );
      deco?.onRender((el) => {
        if (b.mask !== el) {
          b.mask = el;
          el.classList.add("kuro-mask");
          const bar = document.createElement("div");
          bar.className = "kuro-mask-bar";
          bar.textContent = `▸ Ver detalles (${collapse.lines} ${collapse.lines === 1 ? "línea" : "líneas"})`;
          bar.addEventListener("mousedown", (e) => e.stopPropagation());
          bar.addEventListener("click", () => {
            setExpanded(b, true);
            term.focus();
          });
          el.append(bar);
          const { fix } = b;
          if (fix) {
            const hint = document.createElement("div");
            hint.className = "kuro-fix";
            const link = document.createElement("button");
            link.type = "button";
            link.textContent = `¿Quisiste decir ${fixNames.get(b)}?`;
            link.title = `Ejecutar: ${fix}`;
            link.addEventListener("mousedown", (e) => e.stopPropagation());
            link.addEventListener("click", () => {
              if (!builder.running && !altActive) fixes.run(fix);
              term.focus();
            });
            hint.append(link);
            // Debajo del error; si solo hay una fila libre, va junto a "Ver detalles".
            el.classList.toggle("one-row", collapse.to - collapse.from < 2);
            el.prepend(hint);
          }
        }
        const c = cell();
        el.style.height = `${Math.max(endOf(b) - maskMarker.line - b.maskTail, 1) * c.h}px`;
        el.style.width = `${term.cols * c.w}px`;
        el.style.display = b.expanded ? "none" : "";
      });
    }
  };

  // Activa los bloques de la pantalla (y una pantalla de margen por arriba y por abajo)
  // y libera el resto.
  let syncScheduled = false;
  const sync = () => {
    syncScheduled = false;
    const buf = term.buffer.active;
    const from = buf.viewportY - term.rows;
    const to = buf.viewportY + 2 * term.rows;
    const wanted = new Set<Block>();
    // Primer bloque que termina después de `from` (búsqueda binaria).
    let lo = 0;
    let hi = blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].end <= from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < blocks.length && blocks[i].start < to; i++) wanted.add(blocks[i]);
    for (const b of live) {
      if (!wanted.has(b)) {
        release(b);
        live.delete(b);
      }
    }
    for (const b of wanted) {
      if (!live.has(b)) live.add(b);
      activate(b);
    }
  };
  const scheduleSync = () => {
    if (syncScheduled || altActive) return;
    syncScheduled = true;
    requestAnimationFrame(sync);
  };

  // --- Botones al pasar el ratón ---------------------------------------------
  const toolbar = document.createElement("div");
  toolbar.className = "kuro-toolbar";
  toolbar.hidden = true;
  const button = (label: string, title: string, onClick: (b: HTMLButtonElement) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    b.addEventListener("mousedown", (e) => e.stopPropagation());
    b.addEventListener("click", () => onClick(b));
    toolbar.append(b);
    return b;
  };
  const flash = (b: HTMLButtonElement, text: string) => {
    const old = b.textContent;
    b.textContent = text;
    window.setTimeout(() => {
      b.textContent = old;
    }, 900);
  };
  const copy = (b: HTMLButtonElement, text: string) => {
    void navigator.clipboard.writeText(text).catch(() => {});
    flash(b, "Copiado");
  };
  let hover: Block | null = null;
  button("Copiar comando", "Copia el comando", (b) => hover && copy(b, hover.command));
  button("Copiar salida", "Copia la salida completa", (b) => hover && copy(b, outputText(rowsOf(hover.out.line, endOf(hover)))));
  button("Repetir", "Vuelve a escribir el comando y lo ejecuta", () => {
    if (!hover || builder.running || altActive) return;
    term.input(hover.command + "\r", true);
    term.focus();
  });
  const detailsButton = button("Ver detalles", "Muestra u oculta el resto del error", () => {
    if (hover?.collapse) setExpanded(hover, !hover.expanded);
  });
  container.append(toolbar);

  const showToolbar = (b: Block) => {
    hover = b;
    const c = cell();
    const top = Math.max(b.start - term.buffer.active.viewportY, 0) * c.h;
    toolbar.style.top = `${top}px`;
    toolbar.hidden = false;
    detailsButton.hidden = !b.collapse;
    detailsButton.textContent = b.expanded ? "Ocultar detalles" : "Ver detalles";
  };
  const hideToolbar = () => {
    hover = null;
    toolbar.hidden = true;
  };

  let lastY = -1;
  let scheduled = false;
  const updateHover = () => {
    scheduled = false;
    const s = screen();
    if (altActive || !s || lastY < 0) return hideToolbar();
    const r = s.getBoundingClientRect();
    const row = term.buffer.active.viewportY + Math.floor((lastY - r.top) / (r.height / term.rows));
    const b = blockAt(blocks, row);
    if (!b) return hideToolbar();
    showToolbar(b);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(updateHover);
  };
  container.addEventListener("mousemove", (e) => {
    lastY = e.clientY;
    schedule();
  });
  container.addEventListener("mouseleave", () => {
    lastY = -1;
    hideToolbar();
  });
  const scrollSub = term.onScroll(() => {
    if (hover) schedule();
    scheduleSync();
  });
  const resizeSub = term.onResize(scheduleSync);

  // --- Limpiar la pantalla (`cls`, `Clear-Host`) --------------------------------
  // ConPTY manda `ESC[3J` y repinta las filas encima: los marcadores siguen vivos, así que
  // hay que quitar los bloques para que sus máscaras no tapen la salida nueva.
  const clearSub = term.parser.registerCsiHandler({ final: "J" }, (params) => {
    if (params[0] === 3 && !altActive) {
      dropCycle();
      lastFix = null;
      for (const b of [...blocks]) b.prompt.dispose();
    }
    return false; // xterm borra como siempre
  });

  // --- Pantalla completa: sin bloques mientras el búfer alternativo está activo ---
  const bufferSub = term.buffer.onBufferChange((b) => {
    altActive = b.type === "alternate";
    container.classList.toggle("alt", altActive);
    if (altActive) {
      builder.enterFullscreen();
      hideToolbar();
    } else {
      scheduleSync();
    }
  });

  return {
    onMark(mark) {
      if (altActive) return;
      if (mark.kind === "A") dropCycle();
      if (mark.kind === "C") lastFix = null;
      const pos = term.registerMarker(0);
      if (!pos) return;
      cycle.push(pos);
      const raw = builder.mark(mark, pos, term.buffer.active.cursorX);
      if (raw) build(raw);
      else if (mark.kind === "D") dropCycle();
    },
    lastFix: () => lastFix,
    refreshTheme,
    dispose() {
      scrollSub.dispose();
      resizeSub.dispose();
      bufferSub.dispose();
      clearSub.dispose();
      toolbar.remove();
    },
  };
}
