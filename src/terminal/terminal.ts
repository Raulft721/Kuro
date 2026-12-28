import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Channel, invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import { createSettler } from "./settle";
import { needsResize, type TermSize } from "./size";
import { resizeLikeConpty } from "./resize";
import { attachEmojiWidth } from "./unicode";
import { attachRowReuse } from "./rowReuse";
import { snapshot } from "./snapshot";
import { createPromptSync } from "./promptSync";
import { attachShellIntegration } from "./shellIntegration";
import { attachBlocks } from "./blockView";
import { attachSuggest } from "./suggestView";
import { historyEntries, refreshHistory, setHistoryPath } from "./history";
import { attachLinks } from "./linkView";
import { closest, commandName, correctCommand, usage } from "./didYouMean";
import type { ShellKind } from "../tabs/model";
import { xtermTheme, type KuroConfig } from "../config/config";
import { isCopy, isPaste, pasteLines, pasteNeedsWarning } from "./keys";
import { COMMAND_WEIGHT, noteOutput } from "./memory";
import { attachCursorBlink } from "./cursorBlink";
import { confirmDialog } from "../tabs/confirm";
import { parseOwnCommand, type OwnCommand } from "../files/paths";

export interface TerminalHandle {
  id: number; // id de la terminal en Rust
  el: HTMLElement; // su contenedor (la cuadrícula le pone posición y tamaño)
  readonly cwd: string | null; // la última carpeta que dijo la shell
  // Ajusta columnas y filas al hueco actual ya, sin esperar al ResizeObserver.
  fit(): void;
  show(): void;
  hide(): void;
  focus(): void;
  // Aplica fuente, tamaño y colores de la configuración.
  applyConfig(config: KuroConfig): void;
  // Busca `text` hacia delante o hacia atrás; devuelve si hay coincidencias.
  find(text: string, backwards: boolean): boolean;
  clearFind(): void;
  // Escribe `text` + Enter en la shell cuando ya enseñó su primer prompt (o al pasar 5 s).
  run(text: string): Promise<void>;
  // Igual, pero sin el Enter: queda escrito para que el usuario decida.
  prefill(text: string): Promise<void>;
  // Escribe `text` como si se pegara, sin confirmar.
  paste(text: string): void;
  // Lo último que se ve en ella, para enseñarlo si se reabre la pestaña.
  snapshot(): string | undefined;
  // Cierra la shell y quita la terminal de la pantalla.
  dispose(): void;
}

export interface TerminalOptions {
  shell: ShellKind;
  cwd: string | null;
  previous?: string; // lo que tenía la pestaña que se reabre (`snapshot`)
  slot?: number; // posición en la sesión que se recupera: Rust ya pudo lanzar su shell
  onCwd: (id: number, cwd: string) => void;
  // Tamaño en columnas y filas, al crearla y cada vez que cambia.
  onSize: (size: TermSize) => void;
  // Un comando acabó (marca D): hay que recalcular cambios y fase.
  onCommandDone: (id: number) => void;
  // Se ejecutó un comando (su texto).
  onCommandStart: (id: number, command: string) => void;
  // Comando propio de Kuro (`ver`) mandado por la shell con la secuencia OSC 7777.
  onOwnCommand: (id: number, cmd: OwnCommand) => void;
  config: KuroConfig;
  // ¿Está Claude Code abierto en ella?
  isClaude: (id: number) => boolean;
  // Clic (o Ctrl+clic) en una ruta que existe.
  onOpenPath: (path: string, line: number | null, column: number | null) => void;
  // Ctrl+rueda: acercar (1) o alejar (-1).
  onZoom: (step: 1 | -1) => void;
}

// Colores de las coincidencias de la búsqueda (xterm los pide en #RRGGBB).
const SEARCH_DECORATIONS = {
  matchBackground: "#4d5b66",
  matchBorder: "#4d5b66",
  matchOverviewRuler: "#4d5b66",
  activeMatchBackground: "#34dbb0",
  activeMatchBorder: "#34dbb0",
  activeMatchColorOverviewRuler: "#34dbb0",
};

// Crea una terminal dentro de `parent` (ocupa todo su espacio), arranca la shell y
// conecta entrada, salida y tamaño. Queda visible; las pestañas ocultas usan `hide()`.
export async function createTerminal(
  parent: HTMLElement,
  opts: TerminalOptions,
): Promise<TerminalHandle> {
  const container = document.createElement("div");
  container.className = "term";
  container.dataset.fontSize = String(opts.config.fontSize); // lo leen las pruebas
  parent.append(container);

  const term = new Terminal({
    fontFamily: opts.config.fontFamily,
    fontSize: opts.config.fontSize,
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: 5000,
    // Al ganar altura, ConPTY repinta sin recuperar filas del historial: xterm tampoco debe.
    windowsPty: { backend: "conpty" },
    theme: xtermTheme(opts.config.theme),
    // Enlaces que mandan los programas (OSC 8): igual que los detectados, sin el aviso de xterm.
    linkHandler: {
      allowNonHttpProtocols: true, // `file:`; Rust solo abre fuera las URLs web
      activate: (e, uri) => {
        if (e.ctrlKey) links.openUri(uri);
      },
      // El texto de estos enlaces puede no ser su destino: se enseña al pasar el ratón.
      hover: (_e, uri) => {
        container.title = uri;
        links.hoverUri(uri);
      },
      leave: () => {
        container.removeAttribute("title");
        links.hoverUri(null);
      },
    },
  });
  attachEmojiWidth(term);
  const fit = new FitAddon();
  term.loadAddon(fit);
  const search = new SearchAddon();
  term.loadAddon(search);
  term.open(container);

  // Se dibuja con el render DOM de xterm, sin GPU.
  const blink = attachCursorBlink(container);
  const stopRowReuse = attachRowReuse(container);

  // Marcas de la integración de shell: dibujan los bloques y la carpeta (OSC 7) pone el
  // título de la pestaña. Cada comando acabado también va a la consola de depuración.
  let id: number | null = null;
  let lastCwd: string | null = null;
  let promptShown!: () => void;
  const firstPrompt = new Promise<void>((r) => (promptShown = r));
  const links = attachLinks(term, opts.onOpenPath);
  // "¿Quisiste decir…?": la shell dice qué comando no existía y, la primera vez, cuáles hay.
  const commands = new Set(["ver", "fase", "probar"]);
  let notFound: string | null = null;
  const runFix = (command: string) => {
    const typed = suggester.typed();
    if (typed === null) return;
    // Lo que hubiera a medias se borra antes (`\x7f` es la tecla Retroceso).
    term.input("\x7f".repeat([...typed].length) + command + "\r", true);
  };
  const blocks = attachBlocks(term, container, () => opts.config.theme.background, {
    find(command, failed) {
      const wrong = notFound;
      notFound = null;
      if (!wrong || !failed) return null;
      const name = closest(wrong, commands, usage(historyEntries()));
      const fixed = name ? correctCommand(command, wrong, name) : null;
      return name && fixed ? { command: fixed, name } : null;
    },
    run: runFix,
  });
  const suggester = attachSuggest(term, container, opts.shell);
  const sync = createPromptSync(opts.shell !== "cmd");
  let prompted = false; // ya ha salido algún prompt
  attachShellIntegration(
    term,
    (r) => console.log("[kuro] comando", r),
    (cwd) => {
      suggester.onCwd(cwd);
      links.onCwd(cwd);
      lastCwd = cwd;
      if (id !== null) opts.onCwd(id, cwd);
    },
    (mark) => {
      blocks.onMark(mark);
      suggester.onMark(mark);
      sync.onMark(mark);
      if (mark.kind === "B") {
        prompted = true;
        promptShown();
        void refreshHistory();
      }
      if (mark.kind === "D") noteOutput(COMMAND_WEIGHT);
      if (mark.kind === "D" && id !== null) opts.onCommandDone(id);
    },
    (command) => {
      if (id !== null) opts.onCommandStart(id, command);
    },
  );

  // Comandos propios (`ver`): la shell manda `OSC 7777;<comando>;<carpeta>;<argumentos>`.
  term.parser.registerOscHandler(7777, (data) => {
    const cmd = parseOwnCommand(data);
    // La ruta del historial llega antes del primer prompt; después se ignora, para que la
    // salida de un programa no pueda cambiar de dónde salen las sugerencias.
    if (cmd?.name === "history") {
      if (!prompted) setHistoryPath(cmd.args);
    } else if (cmd?.name === "commands") {
      for (const n of cmd.args.split(" ")) {
        const name = commandName(n);
        if (name) commands.add(name);
      }
    } else if (cmd?.name === "notfound") {
      notFound = cmd.args;
    } else if (cmd && id !== null) opts.onOwnCommand(id, cmd);
    return true;
  });

  // `Ctrl+C` con selección copia (sin selección sigue siendo interrumpir). `Ctrl+V` se
  // deja al navegador: dispara el evento `paste` de abajo.
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    if (isCopy(e, term.hasSelection())) {
      void navigator.clipboard.writeText(term.getSelection()).catch(() => {});
      term.clearSelection();
      return false;
    }
    if (isPaste(e)) return false;
    // `Tab` o `→` aceptan la sugerencia; si no la hay, la tecla va a la shell.
    const plain = !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
    if (plain && (e.code === "Tab" || e.code === "ArrowRight") && suggester.accept()) {
      e.preventDefault();
      return false;
    }
    // Con la línea vacía, `Tab` ejecuta la corrección del último comando.
    if (plain && e.code === "Tab") {
      const fix = blocks.lastFix();
      if (fix && suggester.typed() === "") {
        e.preventDefault();
        runFix(fix);
        return false;
      }
    }
    return true;
  });

  // Pegar: con varias líneas se pide confirmar, porque la shell ejecutaría las primeras.
  container.addEventListener(
    "paste",
    (e) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      e.preventDefault();
      e.stopPropagation();
      if (!text) {
        // Una captura: la coge Claude Code del portapapeles con su atajo, que en Windows es Alt+V.
        const image = [...(e.clipboardData?.items ?? [])].some((i) => i.type.startsWith("image/"));
        if (image && id !== null && opts.isClaude(id)) term.input("\x1bv");
        return;
      }
      if (!pasteNeedsWarning(text)) {
        term.paste(text);
        return;
      }
      void confirmDialog(
        `Vas a pegar ${pasteLines(text)} líneas y la shell las puede ejecutar. ¿Pegar?`,
        "Pegar",
      ).then((ok) => {
        if (ok) term.paste(text);
        term.focus();
      });
    },
    true,
  );

  // Ctrl+rueda: zoom en vez de desplazar.
  container.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY !== 0) opts.onZoom(e.deltaY < 0 ? 1 : -1);
    },
    { capture: true, passive: false },
  );

  fit.fit();
  let size: TermSize = { cols: term.cols, rows: term.rows };

  // La salida de la shell llega por un canal de Tauri (más rápido que los eventos globales).
  // Lo corto llega como texto y lo largo como bytes UTF-8 (`pty_message` en Rust).
  // Lo que llegue antes de saber el id y el tamaño de la shell espera: sus marcas necesitan el id.
  const output = new Channel<string | ArrayBuffer>();
  let waiting: (string | Uint8Array)[] | null = [];
  const write = (chunk: string | Uint8Array) => {
    term.write(chunk);
    noteOutput(chunk.length);
  };
  output.onmessage = (data) => {
    const chunk = typeof data === "string" ? data : new Uint8Array(data);
    waiting ? waiting.push(chunk) : write(chunk);
  };

  // La entrada se escucha antes de abrir la shell: lo que llegue antes de tener id se guarda
  // y se manda después.
  let early = "";
  term.onData((data) => {
    suggester.onInput(data);
    blink.onInput();
    if (id === null) {
      early += data;
      return;
    }
    invoke("pty_write", { id, data: sync.input(data) }).catch(() => {});
  });

  let opened: TermSize & { id: number };
  try {
    opened = await invoke<TermSize & { id: number }>("pty_spawn", {
      shell: opts.shell,
      cwd: opts.cwd,
      cols: size.cols,
      rows: size.rows,
      previous: opts.previous ?? null,
      slot: opts.slot ?? null,
      output,
    });
  } catch (err) {
    term.dispose();
    container.remove();
    throw err;
  }
  const ptyId = (id = opened.id);
  // Una shell lanzada al abrir Kuro pinta con el tamaño de la última vez: lo que ya escribió se
  // dibuja con ese y, después, se ajustan las dos al de ahora.
  const other = needsResize(size, opened);
  if (other) {
    size = { cols: opened.cols, rows: opened.rows };
    term.resize(size.cols, size.rows);
  }
  waiting.forEach(write);
  waiting = null;
  opts.onSize(size);
  if (other) term.write("", () => refit());
  if (early) invoke("pty_write", { id: ptyId, data: early }).catch(() => {});

  // Redimensionar por eventos (ResizeObserver), agrupando los de un arrastre. Al ocultar la
  // pestaña el tamaño es 0 y se ignora; al mostrarla vuelve a medirse sola.
  function refit(): void {
    if (!container.isConnected || container.offsetWidth === 0) return;
    // No se usa `fit.fit()`: vacía la pantalla antes de cambiar el tamaño.
    const want = fit.proposeDimensions();
    if (want && needsResize({ cols: term.cols, rows: term.rows }, want)) resizeLikeConpty(term, want.cols, want.rows);
    const next = { cols: term.cols, rows: term.rows };
    if (needsResize(size, next)) {
      size = next;
      opts.onSize(size);
      sync.onResize();
      invoke("pty_resize", { id: ptyId, cols: next.cols, rows: next.rows }).catch(() => {});
    }
  }
  const settler = createSettler(refit);
  let pending = false;
  const observer = new ResizeObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (container.offsetWidth > 0) settler.hit();
    });
  });
  observer.observe(container);

  async function writeAtPrompt(data: string): Promise<void> {
    await Promise.race([firstPrompt, new Promise((r) => setTimeout(r, 5000))]);
    await invoke("pty_write", { id: ptyId, data: sync.input(data) }).catch(() => {});
  }

  return {
    id: ptyId,
    el: container,
    get cwd() {
      return lastCwd;
    },
    fit: refit,
    show() {
      container.classList.remove("hidden");
    },
    hide() {
      container.classList.add("hidden");
    },
    focus() {
      term.focus();
    },
    applyConfig(config) {
      term.options.fontFamily = config.fontFamily;
      term.options.fontSize = config.fontSize;
      container.dataset.fontSize = String(config.fontSize);
      term.options.theme = xtermTheme(config.theme);
      opts.config = config;
      blocks.refreshTheme();
      // El tamaño de letra cambia las columnas y filas: el ResizeObserver no se entera.
      refit();
    },
    find(text, backwards) {
      if (!text) {
        search.clearDecorations();
        return false;
      }
      const o = { decorations: SEARCH_DECORATIONS };
      return backwards ? search.findPrevious(text, o) : search.findNext(text, o);
    },
    clearFind() {
      search.clearDecorations();
      term.clearSelection();
    },
    run: (text) => writeAtPrompt(text + "\r"),
    prefill: (text) => writeAtPrompt(text),
    paste: (text) => term.paste(text),
    snapshot: () => snapshot(term),
    dispose() {
      observer.disconnect();
      settler.cancel();
      blink.dispose();
      stopRowReuse();
      blocks.dispose();
      suggester.dispose();
      links.dispose();
      invoke("pty_close", { id: ptyId }).catch(() => {});
      term.dispose();
      container.remove();
    },
  };
}
