// Franja bajo las terminales: ruta, cambios de git y fase de la pestaña activa. Si hay Claude
// en la pestaña, también su estado y los botones ▶ Probar y ver PROGRESS, y la fase pasa a la
// derecha. Solo manda lo que ya calculó Rust; lo que no aplica no sale.
import type { ClaudeState } from "../claude/state";

export interface Changes {
  files: number;
  added: number;
  removed: number;
}
export interface Phase {
  current: number;
  total: number;
  name: string;
}
export interface PromptInfo {
  changes: Changes | null;
  phase: Phase | null;
  // Comando de arrancar del CLAUDE.md de la carpeta.
  launch?: string | null;
  // ¿Hay PROGRESS.md en la carpeta?
  hasProgress?: boolean;
}

// Lo que necesita la franja cuando hay Claude en la pestaña.
export interface ClaudeBar {
  state: ClaudeState;
  onProbar: () => void;
  onProgress: () => void;
}

// Botones de la barra de Claude que aplican en esa carpeta (sin CLAUDE.md no hay ▶ Probar;
// sin PROGRESS.md no hay ver PROGRESS).
export function claudeButtons(info: PromptInfo | null): ("probar" | "progress")[] {
  const out: ("probar" | "progress")[] = [];
  if (info?.launch) out.push("probar");
  if (info?.hasProgress) out.push("progress");
  return out;
}

export function claudeLabel(s: ClaudeState): string {
  switch (s) {
    case "working":
      return "Claude trabajando";
    case "waiting":
      return "Claude espera";
    case "done":
      return "Claude ha terminado";
    default:
      return "Claude";
  }
}

// Texto de la cajita de cambios: `4 • +103 -20`. Sin cambios, `0`.
export function changesText(c: Changes): string {
  return c.files === 0 ? "0" : `${c.files} • +${c.added} -${c.removed}`;
}

export function phaseText(p: Phase): string {
  return `${p.current}/${p.total}`;
}

// ¿Hay algo que vigilar en esa carpeta? (si no, no se gasta un vigilante)
export function worthWatching(info: PromptInfo | null): boolean {
  return !!info && (info.changes !== null || info.phase !== null || !!info.hasProgress || !!info.launch);
}

function chip(className: string, text: string, title?: string): HTMLElement {
  const el = document.createElement("span");
  el.className = `chip ${className}`.trim();
  el.textContent = text;
  if (title) el.title = title;
  return el;
}

function button(text: string, title: string, onClick: () => void): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "chip chip-button";
  el.textContent = text;
  el.title = title;
  // Que el clic no le quite el foco a la terminal.
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", onClick);
  return el;
}

export function renderPromptBar(el: HTMLElement, cwd: string | null, info: PromptInfo | null, claude?: ClaudeBar | null, onChanges: () => void = () => {}): void {
  el.replaceChildren();
  el.classList.toggle("hidden", cwd === null);
  el.classList.toggle("with-claude", !!claude && cwd !== null);
  if (cwd === null) return;
  el.append(chip("chip-path", cwd, cwd));
  if (info?.changes) {
    const c = info.changes;
    const what = "Archivos cambiados respecto al último commit";
    const box = c.files ? button("", `${what}: clic para verlos`, onChanges) : chip("", "", what);
    box.classList.add("chip-changes");
    if (c.files === 0) {
      box.textContent = "0";
    } else {
      const add = document.createElement("span");
      add.className = "add";
      add.textContent = `+${c.added}`;
      const del = document.createElement("span");
      del.className = "del";
      del.textContent = `-${c.removed}`;
      box.append(`${c.files} • `, add, " ", del);
    }
    el.append(box);
  }
  if (claude) {
    const st = chip("chip-claude", claudeLabel(claude.state));
    st.dataset.claude = claude.state;
    el.append(st);
    for (const b of claudeButtons(info)) {
      if (b === "probar") el.append(button("▶ Probar", `Ejecutar «${info!.launch}» en una pestaña nueva`, claude.onProbar));
      else el.append(button("ver PROGRESS", "Abrir PROGRESS.md", claude.onProgress));
    }
    const spacer = document.createElement("span");
    spacer.className = "spacer";
    el.append(spacer);
  }
  if (info?.phase) el.append(chip("chip-phase", phaseText(info.phase), `Fase ${info.phase.current}/${info.phase.total} · ${info.phase.name}`));
}
