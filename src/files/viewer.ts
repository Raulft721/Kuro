// Pestaña de archivo de `ver`: Markdown renderizado o texto en RAW (un `textarea` con
// números de línea, sin librería de editor).
import { invoke } from "@tauri-apps/api/core";
import type { KuroConfig } from "../config/config";
import { createAutosave } from "./autosave";
import { blockElement, markRendered, paintGutterBars } from "./bars";
import { createFinder } from "./find";
import { diffText, hasMarks, type LineMarks } from "./diff";
import { dirName, fileKind, resolvePath } from "./paths";
import { toggleTask } from "./tasks";
import { serialize, sleep, watchFile } from "./watch";
import { createRowMeter, gutterText, lineAtRow, rowStarts } from "./wrap";

interface FileText {
  text: string;
  eol: "lf" | "crlf";
  bom: boolean;
  stamp: string; // versión del archivo en disco (la da Rust al leer y al guardar)
}

export interface FileViewHandle {
  id: number;
  path: string;
  el: HTMLElement; // su contenedor (la cuadrícula le pone posición y tamaño)
  show(): void;
  hide(): void;
  focus(): void;
  applyConfig(config: KuroConfig): void;
  isDirty(): boolean;
  // Salta a esa línea (desde 1): en RAW pone el cursor; en renderizado, enseña su bloque.
  goTo(line: number, column: number | null): void;
  // Guarda ya lo que el guardado automático tenga pendiente. Si después `isDirty()`, es que
  // no se pudo (conflicto, error o archivo sin guardado automático).
  flush(): Promise<void>;
  // `Ctrl+F` (no en imágenes ni PDF).
  find?(text: string, backwards: boolean): boolean;
  clearFind?(): void;
  dispose(): void;
}

export interface FileViewOptions {
  id: number;
  path: string;
  config: KuroConfig;
  // Guardar solo al escribir. Sin él, se guarda con `Ctrl+S`.
  autosave: boolean;
  // El archivo pasó a tener (o dejó de tener) cambios que no se van a guardar solos.
  onDirty: (id: number, dirty: boolean) => void;
  // Clic en un enlace a otro `.md` (ruta completa).
  onOpen: (path: string) => void;
  onError: (message: string) => void;
}

// Crea la vista dentro de `parent`. Lanza el error de lectura si el archivo no se puede abrir.
export async function createFileView(
  parent: HTMLElement,
  opts: FileViewOptions,
): Promise<FileViewHandle> {
  const kind = fileKind(opts.path);
  if (kind === "image" || kind === "pdf") {
    const { createMediaView } = await import("./media");
    return createMediaView(parent, opts, kind);
  }
  const file = await invoke<FileText>("file_read", { path: opts.path });
  const markdown = kind === "markdown";
  const { id, path } = opts;

  const root = document.createElement("div");
  root.className = "fileview";
  root.tabIndex = -1;

  const rendered = document.createElement("div");
  rendered.className = "fv-rendered markdown";
  rendered.tabIndex = -1;

  const rawBox = document.createElement("div");
  rawBox.className = "fv-raw";
  const gutter = document.createElement("pre");
  gutter.className = "fv-gutter";
  gutter.setAttribute("aria-hidden", "true");
  const area = document.createElement("textarea");
  area.className = "fv-area";
  area.spellcheck = false;
  area.wrap = "off";
  area.value = file.text;
  area.setSelectionRange(0, 0); // al poner el texto, el cursor se va al final y arrastra la vista
  rawBox.append(gutter, area);

  const toggle = document.createElement("button");
  toggle.className = "fv-toggle";
  toggle.tabIndex = -1;

  // Aviso de arriba: archivo borrado o cambiado fuera con cambios sin guardar.
  const banner = document.createElement("div");
  banner.className = "fv-banner hidden";
  const bannerText = document.createElement("span");
  const reloadBtn = document.createElement("button");
  reloadBtn.textContent = "Recargar";
  const keepBtn = document.createElement("button");
  keepBtn.textContent = "Mantener lo mío";
  banner.append(bannerText, reloadBtn, keepBtn);

  root.append(rendered, rawBox, banner);
  if (markdown) root.append(toggle);
  parent.append(root);

  let saved = file.text;
  // Cómo estaba al abrir la pestaña: las barritas cuentan desde aquí, no desde el último cambio.
  const base = file.text;
  let marks: LineMarks | null = null;
  // Texto de disco que está esperando a que el usuario elija (conflicto).
  let conflict: string | null = null;
  // Lo último que falló al guardar solo (no repetir el aviso en cada tecla).
  let saveError: string | null = null;
  let missing = false; // el archivo ya no está en el disco
  let shownDirty = false;
  let wrap = false;
  let starts: number[] | null = null; // fila en la que empieza cada línea, si están partidas
  let mode: "rendered" | "raw" = markdown ? "rendered" : "raw";
  let lines = 0;

  const meter = createRowMeter(area, rawBox);
  const lineHeight = () => parseFloat(getComputedStyle(area).lineHeight) || 0;
  const paintBars = () => paintGutterBars(gutter, marks, lineHeight(), starts);

  let numbers = ""; // lo que hay pintado en la columna
  const paintGutter = (force = false) => {
    const text = area.value.split("\n");
    const n = text.length;
    if (n === lines && !force && !wrap) return;
    if (n !== lines) gutter.style.minWidth = `${String(n).length + 1}ch`;
    lines = n;
    const rows = wrap ? meter.rows(text) : null;
    starts = rows && rowStarts(rows);
    const next = gutterText(rows ?? text.map(() => 1));
    if (next !== numbers) gutter.textContent = numbers = next;
    else if (!force) return;
    paintBars();
    gutter.scrollTop = area.scrollTop;
  };

  // `Alt+Z`: partir las líneas largas. Se sigue viendo la misma línea arriba.
  const setWrap = (on: boolean) => {
    if (on === wrap) return;
    finder.clear(); // su marca iba con las líneas de antes
    const lh = lineHeight();
    const row = lh ? Math.round(area.scrollTop / lh) : 0;
    const top = starts ? lineAtRow(starts, row) : row;
    wrap = on;
    area.wrap = on ? "soft" : "off";
    root.classList.toggle("is-wrap", on);
    paintGutter(true);
    area.scrollTop = (starts ? starts[Math.min(top, starts.length - 1)] : top) * lh;
    gutter.scrollTop = area.scrollTop;
  };

  // Recalcula qué líneas cambiaron respecto a `base`.
  const refreshMarks = () => {
    const m = diffText(base, area.value);
    marks = hasMarks(m) ? m : null;
  };

  const finder = createFinder({
    isRaw: () => mode === "raw",
    rendered,
    area,
    box: rawBox,
    lineTop: (line) => (starts?.[line] ?? line) * lineHeight(),
  });

  const renderNow = async () => {
    finder.clear(); // lo resaltado apuntaba al documento anterior
    const { renderMarkdown } = await import("./markdown");
    rendered.innerHTML = renderMarkdown(area.value);
    markRendered(rendered, marks);
  };

  let marksTimer = 0;
  const scheduleMarks = () => {
    clearTimeout(marksTimer);
    marksTimer = window.setTimeout(() => {
      refreshMarks();
      paintBars();
    }, 150);
  };

  const setMode = async (next: "rendered" | "raw") => {
    finder.clear();
    mode = next;
    clearTimeout(marksTimer);
    refreshMarks();
    if (next === "rendered") await renderNow();
    root.classList.toggle("is-raw", next === "raw");
    toggle.textContent = next === "raw" ? "Ver" : "RAW";
    toggle.title = next === "raw" ? "Ver renderizado" : "Editar el texto (RAW)";
    paintGutter(true);
    focus();
  };

  const focus = () => (mode === "raw" ? area.focus() : rendered.focus());

  const goTo = (line: number, column: number | null) => {
    if (mode === "rendered") {
      const el = blockElement(rendered, line - 1);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.remove("fv-target");
      void el.offsetWidth; // para que el destello se repita
      el.classList.add("fv-target");
      return;
    }
    const rows = area.value.split("\n");
    const i = Math.min(Math.max(line, 1), rows.length) - 1;
    const start = rows.slice(0, i).reduce((n, r) => n + r.length + 1, 0);
    const at = start + Math.min(Math.max((column ?? 1) - 1, 0), rows[i].length);
    area.focus();
    area.setSelectionRange(at, at);
    area.scrollTop = Math.max((starts?.[i] ?? i) * lineHeight() - area.clientHeight / 2, 0);
    gutter.scrollTop = area.scrollTop;
  };

  const isDirty = () => area.value !== saved;
  // El punto de la pestaña solo sale si lo escrito no se va a guardar solo.
  const setDirty = () => {
    const now = isDirty() && (!opts.autosave || conflict !== null || missing || saveError !== null);
    if (now !== shownDirty) {
      shownDirty = now;
      opts.onDirty(id, now);
    }
  };

  // Guardar y releer van de uno en uno: así la relectura que provoca un guardado nunca
  // compara con lo que se estaba escribiendo en ese momento.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  // `force` (`Ctrl+S`): escribe pase lo que pase en el disco. Sin él, si otro programa cambió
  // el archivo no se toca: se relee y, si hace falta, se avisa del conflicto.
  const save = (force: boolean) =>
    inTurn(async () => {
      const text = area.value;
      if (!force && (text === saved || conflict !== null || missing)) return;
      try {
        const expected = force ? null : file.stamp;
        file.stamp = await invoke<string>("file_write", { path, text, eol: file.eol, bom: file.bom, expected });
      } catch (e) {
        if (!force && String(e) === "changed") return void syncFromDisk();
        const message = `No se pudo guardar: ${e}`;
        if (force || message !== saveError) opts.onError(message);
        saveError = message;
        setDirty();
        return;
      }
      saved = text;
      conflict = null;
      saveError = null;
      missing = false;
      banner.classList.add("hidden");
      setDirty();
    });
  const autosave = createAutosave(() => save(false));
  const flush = async () => {
    if (!opts.autosave) return;
    await autosave.flush();
    await queue; // un cambio de fuera puede haber pedido releer
  };

  // ---- Recarga cuando el archivo cambia en disco ----
  const showBanner = (text: string, buttons: boolean) => {
    bannerText.textContent = text;
    reloadBtn.classList.toggle("hidden", !buttons);
    keepBtn.classList.toggle("hidden", !buttons);
    banner.classList.remove("hidden");
  };

  // Pone `text` (de disco) en la vista sin mover el scroll ni el cursor.
  const applyDisk = async (text: string) => {
    const top = area.scrollTop;
    const left = area.scrollLeft;
    const renderedTop = rendered.scrollTop;
    const caret = Math.min(area.selectionStart, text.length);
    area.value = text;
    saved = text;
    conflict = null;
    banner.classList.add("hidden");
    area.setSelectionRange(caret, caret);
    refreshMarks();
    paintGutter(true);
    if (mode === "rendered") await renderNow();
    area.scrollTop = top;
    area.scrollLeft = left;
    gutter.scrollTop = top;
    rendered.scrollTop = renderedTop;
    setDirty();
  };

  const readDisk = async () => {
    let next: FileText | null = null;
    let error: unknown = null;
    // El guardado atómico borra y crea: se reintenta antes de decir que no existe.
    for (let i = 0; i < 3 && !next; i++) {
      try {
        next = await invoke<FileText>("file_read", { path });
      } catch (e) {
        error = e;
        await sleep(200);
      }
    }
    if (!next) {
      missing = true;
      setDirty();
      showBanner(
        String(error).startsWith("No existe") ? "El archivo ya no existe" : `No se puede leer el archivo: ${error}`,
        false,
      );
      return;
    }
    file.eol = next.eol;
    file.bom = next.bom;
    file.stamp = next.stamp;
    missing = false;
    if (conflict === null) banner.classList.add("hidden");
    if (next.text === saved) {
      // Es lo que ya tenemos (p. ej. nuestro propio guardado), o lo de fuera se deshizo.
      conflict = null;
      banner.classList.add("hidden");
      setDirty();
      if (opts.autosave && isDirty()) autosave.touch(); // lo escrito mientras tanto
      return;
    }
    if (area.value === saved) {
      await applyDisk(next.text);
    } else if (next.text === area.value) {
      // Fuera escribieron justo lo mismo que tengo: no hay conflicto.
      saved = next.text;
      conflict = null;
      banner.classList.add("hidden");
      setDirty();
    } else {
      conflict = next.text;
      setDirty();
      showBanner("El archivo ha cambiado fuera", true);
    }
  };
  const syncFromDisk = serialize(() => inTurn(readDisk));
  reloadBtn.onclick = () => {
    if (conflict !== null) void applyDisk(conflict).then(focus);
  };
  keepBtn.onclick = () => {
    if (conflict !== null) saved = conflict;
    conflict = null;
    banner.classList.add("hidden");
    setDirty();
    if (opts.autosave) autosave.touch();
    focus();
  };
  const unwatch = watchFile(path, syncFromDisk);

  const applyConfig = (config: KuroConfig) => {
    root.style.setProperty("--fv-font", config.fontFamily);
    root.style.setProperty("--fv-size", `${config.fontSize}px`);
    root.style.setProperty("--fv-bg", config.theme.background);
    root.style.setProperty("--fv-fg", config.theme.foreground);
    root.style.setProperty("--fv-selection", config.theme.selection);
    setWrap(config.wordWrap);
    if (lines) paintGutter(true); // otra letra: otras filas
  };
  applyConfig(opts.config);

  area.addEventListener("input", () => {
    finder.clear();
    paintGutter();
    setDirty();
    scheduleMarks();
    if (opts.autosave) autosave.touch();
  });
  area.addEventListener("blur", () => void flush());
  // Otro ancho parte las líneas por otro sitio (y al enseñar la pestaña ya se puede medir).
  let width = 0;
  const resized = new ResizeObserver(() => {
    if (!wrap || area.clientWidth === width) return;
    width = area.clientWidth;
    finder.clear();
    if (width) paintGutter(true);
  });
  resized.observe(area);
  area.addEventListener("scroll", () => {
    gutter.scrollTop = area.scrollTop;
  });
  area.addEventListener("keydown", (e) => {
    // Tab escribe espacios en vez de sacar el foco del editor.
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      document.execCommand("insertText", false, "  ");
    }
  });
  root.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      if (mode === "raw") void save(true);
    }
  });
  toggle.onclick = () => void flush().then(() => setMode(mode === "raw" ? "rendered" : "raw"));

  // Clic en una casilla: cambia su línea en el texto y se guarda sola.
  rendered.addEventListener("click", (e) => {
    const box = e.target as HTMLElement;
    if (!box.matches("input.task")) return;
    e.preventDefault(); // la pinta el renderizado, según lo que diga el texto
    const line = parseInt(box.closest<HTMLElement>("li[data-l]")?.dataset.l ?? "", 10);
    const change = toggleTask(area.value, line);
    if (!change) return;
    area.setRangeText(change.mark, change.at, change.at + 1);
    refreshMarks();
    const top = rendered.scrollTop;
    void renderNow().then(() => (rendered.scrollTop = top));
    setDirty();
    void flush();
  });

  // Los enlaces no navegan la ventana: los `.md` relativos se abren con `ver`.
  rendered.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const rel = a.getAttribute("data-ver");
    if (rel === null) return;
    const full = resolvePath(dirName(path), rel);
    if (full) opts.onOpen(full);
  });
  rendered.addEventListener("pointerdown", () => rendered.focus({ preventScroll: true }));

  await setMode(mode);
  root.classList.add("hidden");

  return {
    id,
    path,
    el: root,
    show: () => root.classList.remove("hidden"),
    hide: () => root.classList.add("hidden"),
    find: (text, backwards) => finder.find(text, backwards),
    clearFind: () => finder.clear(),
    focus,
    applyConfig,
    isDirty,
    goTo,
    flush,
    dispose: () => {
      autosave.cancel();
      resized.disconnect();
      clearTimeout(marksTimer);
      unwatch();
      root.remove();
    },
  };
}
