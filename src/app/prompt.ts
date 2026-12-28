// Cajitas del prompt (ruta, cambios de git, fase) y barra de Claude de la pestaña activa.
// Se recalculan al cambiar de pestaña o carpeta, al acabar un comando y cuando cambian
// archivos de la carpeta activa. Las peticiones seguidas se agrupan, y para una misma carpeta
// solo hay una en marcha: si llega otra mientras tanto, se repite al acabar.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ClaudeTracker } from "../claude/claude";
import { resolvePath } from "../files/paths";
import type { TabsModel } from "../tabs/model";
import { renderPromptBar, worthWatching, type PromptInfo } from "../terminal/promptbar";
import type { Settings } from "./settings";
import type { Tabs } from "./tabs";

export interface PromptOptions {
  el: HTMLElement;
  model: TabsModel;
  settings: Settings;
  claude: ClaudeTracker;
  // Función porque las pestañas se crean después (se necesitan mutuamente).
  tabs: () => Tabs;
  onChanges: (cwd: string) => void; // clic en la cajita de cambios
}

export interface Prompt {
  // Pinta la franja con lo último calculado.
  render(): void;
  // Al recuperar la sesión: enseña la franja con la carpeta que tendrá la pestaña activa.
  reserve(cwd: string | null): void;
  // Vuelve a calcularla.
  refresh(): void;
}

// Un comando que acaba avisa dos veces seguidas (fin y carpeta): con esto basta para juntarlas.
const GROUP_MS = 15;
// Si se acaba de pedir (pasar deprisa por las pestañas), se espera más para no lanzar git de sobra.
const BUSY_GROUP_MS = 60;
const BUSY_WINDOW_MS = 300;
// Entre escribirle un comando a Claude y el `Enter`.
const ENTER_MS = 150;

export function createPrompt({ el, model, settings, claude, tabs, onChanges }: PromptOptions): Prompt {
  let timer: number | undefined;
  let lastSeq = 0;
  let lastStart = -Infinity;
  let running: string | null = null; // carpeta de la petición en marcha
  let again = false; // ha cambiado algo desde que se pidió
  let sending = false; // se está escribiendo `/remote-control`
  let watched: string | null = null;
  let lastCwd: string | null = null;
  let lastInfo: PromptInfo | null = null;

  function render(): void {
    const id = model.activeId;
    const state = id !== null ? claude.stateOf(id) : "none";
    // Lo calculado vale solo para su carpeta: al cambiar de pestaña no se enseña lo de la anterior.
    const cwd = model.active?.cwd ?? null;
    renderPromptBar(
      el,
      cwd,
      cwd !== null && cwd === lastCwd ? lastInfo : null,
      id === null || state === "none"
        ? null
        : {
            state,
            canWrite: claude.canWrite(id),
            onProbar: () => void probarInNewTab(),
            onProgress: () => void openFromCwd("PROGRESS.md"),
            onPhase: () => void (lastInfo?.phase && openFromCwd(`docs/plan/${lastInfo.phase.file}`)),
            onRemote: () => void remoteControl(id),
          },
      () => cwd !== null && onChanges(cwd),
    );
  }

  // ▶ Probar: pestaña nueva en esa carpeta que ejecuta `probar`, para no pisar a Claude.
  async function probarInNewTab(): Promise<void> {
    const cwd = model.active?.cwd ?? null;
    if (!cwd || cwd !== lastCwd || !lastInfo?.launch) return;
    const { defaultShell } = settings;
    const shell = model.active?.file !== undefined ? defaultShell : (model.active?.shell ?? defaultShell);
    const id = await tabs().openTab(shell, cwd);
    if (id !== null) await tabs().terms.get(id)?.run("probar");
  }

  // ver PROGRESS y ver fase: abre su pestaña o va a ella si ya está.
  async function openFromCwd(file: string): Promise<void> {
    const cwd = model.active?.cwd ?? null;
    const path = cwd ? resolvePath(cwd, file) : null;
    if (path) await tabs().openFile(path);
  }

  // remote control: escribe el comando en el Claude de esa pestaña.
  async function remoteControl(id: number): Promise<void> {
    if (sending || !claude.canWrite(id)) return;
    const term = tabs().terms.get(id);
    if (!term) return;
    sending = true;
    try {
      await term.prefill("/remote-control");
      // El `Enter` va aparte: Claude toma por texto pegado lo que le llega de golpe.
      await new Promise((r) => setTimeout(r, ENTER_MS));
      if (claude.canWrite(id)) await term.run("");
    } finally {
      sending = false;
    }
  }

  function refresh(): void {
    clearTimeout(timer);
    const recent = performance.now() - lastStart < BUSY_WINDOW_MS;
    timer = window.setTimeout(() => void update(), recent ? BUSY_GROUP_MS : GROUP_MS);
  }

  async function update(): Promise<void> {
    const cwd = model.active?.cwd ?? null;
    if (cwd !== null && cwd === running) {
      again = true;
      return;
    }
    const seq = ++lastSeq;
    running = cwd;
    again = false;
    if (cwd === null) {
      lastCwd = null;
      lastInfo = null;
      render();
      return;
    }
    lastStart = performance.now();
    let info: PromptInfo | null = null;
    try {
      info = await invoke<PromptInfo>("prompt_info", { cwd, withPhase: settings.config.phaseIndicator });
    } catch (e) {
      console.error("[kuro] prompt_info", e);
    }
    if (seq !== lastSeq) return; // ya se pidió la de otra carpeta
    running = null;
    lastCwd = cwd;
    lastInfo = info;
    render();
    // Solo se vigila si hay algo que enseñar (no se vigila el escritorio ni C:\).
    const want = worthWatching(info) ? cwd : null;
    if (want !== watched) {
      watched = want;
      invoke("dir_watch", { cwd: want }).catch(() => {});
    }
    if (again) void update();
  }
  void listen("kuro-dir-changed", () => refresh());

  return { render, reserve: (cwd) => renderPromptBar(el, cwd, null), refresh };
}
