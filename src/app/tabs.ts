// Las pestañas y lo que hay dentro (terminales y archivos): abrir, enseñar y cerrar.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ClaudeTracker } from "../claude/claude";
import { isClaudeCommand } from "../claude/state";
import { dirName, resolvePath, type OwnCommand } from "../files/paths";
import { createFileView, type FileViewHandle } from "../files/viewer";
import { createGrid, type Cell } from "../grid/grid";
import { confirmDialog } from "../tabs/confirm";
import type { ShellKind, TabsModel } from "../tabs/model";
import type { TabBar } from "../tabs/tabbar";
import type { SearchBar } from "../terminal/searchbar";
import { createTerminal, type TerminalHandle } from "../terminal/terminal";
import { toast } from "../ui";
import type { Prompt } from "./prompt";
import type { SessionSaver } from "./session";
import type { Settings } from "./settings";

export interface TabsOptions {
  host: HTMLElement;
  model: TabsModel;
  settings: Settings;
  session: SessionSaver;
  claude: ClaudeTracker;
  bar: TabBar;
  prompt: Prompt;
  search: SearchBar;
}

export interface Tabs {
  readonly terms: ReadonlyMap<number, TerminalHandle>;
  readonly views: ReadonlyMap<number, FileViewHandle>;
  select(id: number): void;
  // `slot`: posición en la sesión que se recupera (su shell puede estar ya lanzada).
  makeTerminal(shell: ShellKind, cwd: string | null, previous?: string, slot?: number): Promise<TerminalHandle>;
  register(handle: TerminalHandle, shell: ShellKind, cwd: string | null): boolean;
  openTab(shell: ShellKind, cwd: string | null, previous?: string, slot?: number): Promise<number | null>;
  // Reabre la última pestaña cerrada, en el sitio en el que estaba y con lo que se veía en ella.
  reopen(): Promise<void>;
  openFile(path: string, activate?: boolean, line?: number | null, column?: number | null): Promise<boolean>;
  closeTab(id: number, ask: boolean): Promise<void>;
  readonly gridOpen: boolean;
  toggleGrid(): void;
  // ¿Se puede ir a ella con `Ctrl+Tab`? En la cuadrícula, solo a las que están a la vista.
  isReachable(id: number): boolean;
  // Pone al día las cabeceras y el reparto de la cuadrícula (si está abierta).
  syncGrid(): void;
}

export function createTabs({ host, model, settings, session, claude, bar, prompt, search }: TabsOptions): Tabs {
  const terms = new Map<number, TerminalHandle>();
  const views = new Map<number, FileViewHandle>(); // pestañas de archivo (`ver`), con id negativo
  let nextFileId = -1;

  const cell = (id: number): Cell | undefined => terms.get(id) ?? views.get(id);
  const grid = createGrid({
    host,
    model,
    cell,
    claudeState: (id) => claude.stateOf(id),
    onRemove: (id) => removeFromGrid(id),
    onClose: (id) => void closeTab(id, true),
    onSwap: (from, to) => {
      model.swap(from, to);
      select(from);
    },
  });

  // Enseña la pestaña `id` y esconde las demás (sin destruirlas). En la cuadrícula siguen a la
  // vista todas las que estén en ella; ir a una que se había quitado la vuelve a poner.
  function select(id: number): void {
    model.activate(id);
    claude.seen(id);
    if (grid.isOpen) grid.setShown(id, true);
    const shown = (cid: number) => (grid.isOpen ? grid.has(cid) : cid === id);
    for (const [cid, c] of [...terms, ...views]) shown(cid) ? c.show() : c.hide();
    bar.render();
    prompt.render(); // el estado de Claude es el de esta pestaña
    search.refresh();
    prompt.refresh();
    if (grid.isOpen) cell(id)?.el.scrollIntoView({ block: "nearest" });
    cell(id)?.focus();
    session.schedule();
  }

  function toggleGrid(): void {
    if (model.activeId === null) return;
    search.close();
    grid.isOpen ? grid.close() : grid.open();
    select(model.activeId);
  }

  // La pestaña de la cuadrícula más cercana a la posición `index` de la barra.
  const inGridNear = (index: number): number | undefined =>
    (model.tabs.slice(index).find((t) => grid.has(t.id)) ?? model.tabs.slice(0, index).reverse().find((t) => grid.has(t.id)))
      ?.id;

  // Quita una celda sin cerrar su pestaña. Si era la única, sale de la cuadrícula.
  function removeFromGrid(id: number): void {
    grid.setShown(id, false);
    const next = id === model.activeId ? inGridNear(model.numberOf(id) - 1) : model.activeId!;
    if (next !== undefined) return select(next);
    grid.setShown(id, true);
    toggleGrid();
  }

  // En la cuadrícula, hacer clic en una celda la convierte en la pestaña activa.
  function focused(target: Node | null): void {
    if (!grid.isOpen || !target) return;
    const id = model.tabs.find((t) => cell(t.id)?.el.contains(target))?.id;
    if (id === undefined || id === model.activeId) return;
    model.activate(id);
    claude.seen(id);
    bar.render();
    prompt.render();
    search.refresh();
    prompt.refresh();
    session.schedule();
  }
  host.addEventListener("focusin", (e) => focused(e.target as Node));
  // El visor de PDF es un marco aparte: al pulsar en él, la página solo se entera de que pierde el foco.
  window.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement?.tagName === "IFRAME") focused(document.activeElement);
  }));

  // Crea la terminal (y su shell) sin registrarla todavía en las pestañas.
  const makeTerminal = (shell: ShellKind, cwd: string | null, previous?: string, slot?: number) =>
    createTerminal(host, {
      shell,
      cwd,
      previous,
      slot,
      onSize: (size) => {
        if (!grid.isOpen) session.setSize(size); // en la cuadrícula es solo el de su hueco
      },
      config: settings.config,
      onZoom: (step) => settings.zoom(step),
      onOpenPath: (path, line, column) => void openLink(path, line, column),
      isClaude: (id) => model.tabs.some((t) => t.id === id && t.claude === true),
      onCwd: (id, dir) => {
        model.setCwd(id, dir);
        bar.render();
        session.schedule();
        if (id === model.activeId) prompt.refresh();
      },
      onCommandDone: (id) => {
        claude.gone(id); // si era `claude`, ya terminó
        if (id === model.activeId) prompt.refresh();
      },
      onCommandStart: (id, command) => {
        if (isClaudeCommand(command)) {
          claude.started(id);
          void claude.offerHook();
        }
      },
      onOwnCommand: (id, cmd) => void ownCommand(id, cmd),
    });

  // ---- Archivos (`ver`) ----
  // Abre el archivo en una pestaña nueva o, si ya está abierto, va a la que lo tiene.
  // Con `line`, además salta a esa línea.
  async function openFile(
    path: string,
    activate = true,
    line: number | null = null,
    column: number | null = null,
  ): Promise<boolean> {
    // Ir a la pestaña (y, si se pidió, a la línea).
    const show = (id: number) => {
      if (!activate) return;
      select(id);
      if (line !== null) views.get(id)?.goTo(line, column);
    };
    const existing = model.findFile(path);
    if (existing) {
      show(existing.id);
      return true;
    }
    const id = nextFileId--;
    try {
      const view = await createFileView(host, {
        id,
        path,
        config: settings.config,
        // La configuración se aplica en directo: a medio escribir (un 1 antes del 14) no vale.
        autosave: !/\\kuro\\config\.json$/i.test(path),
        onDirty: (vid, dirty) => {
          const tab = model.tabs.find((t) => t.id === vid);
          if (tab) tab.dirty = dirty;
          bar.render();
        },
        onOpen: (p) => void openFile(p),
        onError: (m) => toast(m),
      });
      // Otra apertura del mismo archivo pudo terminar antes.
      const again = model.findFile(path);
      if (again) {
        view.dispose();
        show(again.id);
        return true;
      }
      views.set(id, view);
      model.open({ id, shell: settings.defaultShell, cwd: dirName(path), file: path });
      if (activate) show(id);
      else bar.render();
      return true;
    } catch (e) {
      toast(String(e));
      return false;
    }
  }

  // Clic en una ruta de la terminal: siempre a pestaña completa. En la cuadrícula se sale de ella
  // y el archivo no le quita sitio a las terminales al volver (para tenerlo ahí está `ver`).
  async function openLink(path: string, line: number | null, column: number | null): Promise<void> {
    const isNew = !model.findFile(path);
    if (!(await openFile(path, false))) return;
    const tab = model.findFile(path);
    if (!tab) return;
    if (grid.isOpen) {
      search.close();
      grid.close();
      if (isNew) grid.setShown(tab.id, false);
    }
    await openFile(path, true, line, column);
  }

  // `probar` en cmd (PowerShell lo hace entero él): escribe el comando de arrancar en la misma
  // shell, o avisa de que no lo hay. Llega justo antes del prompt siguiente.
  async function probarInShell(termId: number, cmd: OwnCommand): Promise<void> {
    const base = cmd.cwd ?? model.tabs.find((t) => t.id === termId)?.cwd ?? null;
    const command = base ? await invoke<string | null>("launch_command", { cwd: base }) : null;
    const text = command ?? "echo No hay comando de arrancar en CLAUDE.md";
    await terms.get(termId)?.run(text);
  }

  // `ver [archivo]` (sin nada: `PROGRESS.md`). La shell ya avisa en rojo si no existe;
  // esto cubre cmd, que no comprueba.
  async function ownCommand(termId: number, cmd: OwnCommand): Promise<void> {
    if (cmd.name === "probar") return void probarInShell(termId, cmd);
    if (cmd.name !== "ver") return;
    const arg = cmd.args.trim() || "PROGRESS.md";
    const base = cmd.cwd ?? model.tabs.find((t) => t.id === termId)?.cwd ?? null;
    const path = resolvePath(base, arg);
    const kind = path ? await invoke<string>("path_kind", { path }) : "none";
    if (!path || kind === "none") return void toast(`No existe ${arg} en esta carpeta`);
    if (kind === "dir") return void toast(`${arg} es una carpeta`);
    const t0 = performance.now();
    await openFile(path);
    console.log("[kuro] ver", Math.round(performance.now() - t0), "ms"); // lo leen las pruebas
  }

  // Terminales que terminaron antes de tener pestaña (la shell salió mientras se abría).
  const exitedEarly = new Set<number>();

  // Añade una terminal ya creada a las pestañas. Devuelve false si su shell ya había muerto.
  function register(handle: TerminalHandle, shell: ShellKind, cwd: string | null): boolean {
    if (exitedEarly.delete(handle.id)) {
      handle.dispose();
      if (model.tabs.length === 0) void invoke("app_exit");
      return false;
    }
    terms.set(handle.id, handle);
    // Una shell ya lanzada pudo decir su carpeta antes de tener pestaña.
    model.open({ id: handle.id, shell, cwd: handle.cwd ?? cwd });
    return true;
  }

  // Abre una pestaña nueva. Mientras arranca la shell se ignoran más aperturas seguidas
  // (un `Ctrl+T` mantenido no debe abrir decenas).
  let opening = false;
  async function openTab(shell: ShellKind, cwd: string | null, previous?: string, slot?: number): Promise<number | null> {
    if (opening) return null;
    opening = true;
    try {
      const handle = await makeTerminal(shell, cwd, previous, slot);
      if (register(handle, shell, cwd)) {
        select(handle.id);
        return handle.id;
      }
    } catch (err) {
      console.error("[kuro] no se pudo abrir la pestaña", err);
    } finally {
      opening = false;
    }
    return null;
  }

  async function reopen(): Promise<void> {
    if (opening) return; // no gastar otra de la lista si aún se está abriendo la anterior
    const last = model.takeClosed();
    if (!last) return;
    const count = model.tabs.length;
    if (last.file) await openFile(last.file);
    else await openTab(last.shell, last.cwd, last.text);
    if (model.tabs.length === count) return; // no se abrió, o el archivo ya estaba abierto
    const tab = model.tabs[model.tabs.length - 1];
    tab.name = last.name;
    tab.color = last.color;
    model.move(tab.id, last.index);
    // Tenía Claude: el comando para seguir la conversación queda escrito, a falta del Enter.
    if (last.claude) void terms.get(tab.id)?.prefill(last.claude);
    bar.render();
    session.schedule();
  }

  // Cierra una pestaña. Con `ask`, pide confirmación si la shell tiene un programa en marcha
  // (o si el archivo tiene cambios sin guardar). Cerrar la última cierra la app.
  async function closeTab(id: number, ask: boolean): Promise<void> {
    const view = views.get(id);
    if (view) {
      await view.flush();
      if (ask && view.isDirty()) {
        const ok = await confirmDialog(
          `${view.path.slice(view.path.lastIndexOf("\\") + 1)} tiene cambios sin guardar. Si lo cierras, se perderán.`,
          "Cerrar sin guardar",
        );
        if (!ok) {
          view.focus();
          return;
        }
      }
      if (!views.has(id)) return;
      view.dispose();
      views.delete(id);
      finishClose(id);
      return;
    }
    const term = terms.get(id);
    if (!term) return;
    if (ask && (await invoke<boolean>("pty_busy", { id }))) {
      const ok = await confirmDialog(
        "Hay un programa en marcha en esta pestaña. Si la cierras, se detendrá.",
        "Cerrar pestaña",
      );
      if (!ok) {
        terms.get(model.activeId ?? -1)?.focus();
        return;
      }
    }
    if (!terms.has(id)) return; // se cerró mientras se preguntaba
    const extra = { text: term.snapshot(), claude: claude.resumeCommand(id) };
    term.dispose();
    terms.delete(id);
    claude.gone(id);
    finishClose(id, extra);
  }

  // Quita la pestaña del modelo y pasa a otra; si no queda ninguna, cierra la app.
  function finishClose(id: number, extra?: { text?: string; claude?: string }): void {
    const index = model.numberOf(id) - 1;
    model.close(id, extra);
    if (model.tabs.length === 0) {
      session.cancel(); // se conserva la última sesión con pestañas
      void invoke("app_exit");
      return;
    }
    // En la cuadrícula se sigue en una de las que están a la vista, si queda alguna.
    const next = grid.isOpen && !grid.has(model.activeId!) ? inGridNear(index) : undefined;
    select(next ?? model.activeId!);
  }

  // La shell terminó sola (`exit`): se cierra solo su pestaña.
  void listen<number>("pty-exit", (e) => {
    if (terms.has(e.payload)) void closeTab(e.payload, false);
    else exitedEarly.add(e.payload);
  });

  return {
    terms,
    views,
    select,
    makeTerminal,
    register,
    openTab,
    reopen,
    openFile,
    closeTab,
    get gridOpen() {
      return grid.isOpen;
    },
    toggleGrid,
    isReachable: (id) => !grid.isOpen || grid.has(id),
    syncGrid: () => grid.update(),
  };
}
