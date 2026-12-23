// Cajitas del prompt (ruta, cambios de git, fase) y barra de Claude de la pestaña activa.
// Se recalculan al cambiar de pestaña o carpeta, al acabar un comando y cuando cambian
// archivos de la carpeta activa. Las peticiones seguidas se agrupan y se descartan las viejas.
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
  // Vuelve a calcularla.
  refresh(): void;
}

export function createPrompt({ el, model, settings, claude, tabs, onChanges }: PromptOptions): Prompt {
  let timer: number | undefined;
  let lastSeq = 0;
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
      state === "none" ? null : { state, onProbar: () => void probarInNewTab(), onProgress: () => void openProgress() },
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

  // ver PROGRESS: abre su pestaña o va a ella si ya está.
  async function openProgress(): Promise<void> {
    const cwd = model.active?.cwd ?? null;
    const path = cwd ? resolvePath(cwd, "PROGRESS.md") : null;
    if (path) await tabs().openFile(path);
  }

  function refresh(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => void update(), 60);
  }

  async function update(): Promise<void> {
    const cwd = model.active?.cwd ?? null;
    const seq = ++lastSeq;
    if (cwd === null) {
      lastCwd = null;
      lastInfo = null;
      render();
      return;
    }
    let info: PromptInfo | null = null;
    try {
      info = await invoke<PromptInfo>("prompt_info", { cwd, withPhase: settings.config.phaseIndicator });
    } catch (e) {
      console.error("[kuro] prompt_info", e);
    }
    if (seq !== lastSeq) return; // llegó otra petición más nueva
    lastCwd = cwd;
    lastInfo = info;
    render();
    // Solo se vigila si hay algo que enseñar (no se vigila el escritorio ni C:\).
    const want = worthWatching(info) ? cwd : null;
    if (want !== watched) {
      watched = want;
      invoke("dir_watch", { cwd: want }).catch(() => {});
    }
  }
  void listen("kuro-dir-changed", () => refresh());

  return { render, refresh };
}
