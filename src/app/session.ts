// Sesión (session.json): guardar las pestañas abiertas y recuperarlas al arrancar.
import { invoke } from "@tauri-apps/api/core";
import type { ShellKind, TabsModel } from "../tabs/model";
import type { Settings } from "./settings";
import type { Tabs } from "./tabs";

export interface SessionSaver {
  save(): Promise<void>;
  // Guarda al cambiar las pestañas, agrupando cambios seguidos.
  schedule(): void;
  // Olvida el guardado pendiente: se conserva lo último que se guardó.
  cancel(): void;
}

export function createSessionSaver(model: TabsModel): SessionSaver {
  let timer: number | undefined;
  const cancel = () => clearTimeout(timer);

  function save(): Promise<void> {
    cancel();
    if (model.tabs.length === 0) return Promise.resolve();
    const session = {
      tabs: model.tabs.map((t) => ({ shell: t.shell, cwd: t.cwd, file: t.file ?? null, name: t.name ?? null, color: t.color ?? null })),
      active: Math.max(0, model.tabs.findIndex((t) => t.id === model.activeId)),
    };
    return invoke<void>("session_save", { session }).catch((e) => console.error("[kuro] sesión", e));
  }

  function schedule(): void {
    cancel();
    timer = window.setTimeout(() => void save(), 300);
  }

  return { save, schedule, cancel };
}

// Recrea las pestañas de la sesión guardada (en paralelo, para arrancar rápido).
// Devuelve false si no había ninguna que recuperar.
export async function restoreSession(model: TabsModel, settings: Settings, tabs: Tabs): Promise<boolean> {
  const session = await invoke<{
    tabs: { shell: ShellKind; cwd: string | null; file: string | null; name: string | null; color: string | null }[];
    active: number;
  }>("session_get");
  if (session.tabs.length === 0) return false;
  const shells = await settings.availableShells();
  const wanted = session.tabs.map((t) => ({
    shell: shells.includes(t.shell) ? t.shell : settings.defaultShell,
    cwd: t.cwd,
    file: t.file,
  }));
  // Las terminales se abren en paralelo; los archivos se leen aparte (si ya no existen, se saltan).
  const handles = await Promise.all(
    wanted.map((w) => (w.file ? null : tabs.makeTerminal(w.shell, w.cwd).catch(() => null))),
  );
  let activeId: number | null = null;
  handles.forEach((h, i) => {
    if (h && tabs.register(h, wanted[i].shell, wanted[i].cwd) && i === session.active) activeId = h.id;
  });
  // Los archivos se abren después, en el orden guardado, y se colocan en su sitio.
  const order = wanted.map((w, i) => (w.file ? `f${i}` : handles[i] ? `t${handles[i]!.id}` : ""));
  for (const [i, w] of wanted.entries()) {
    if (w.file && (await tabs.openFile(w.file, false)) && i === session.active) {
      activeId = model.findFile(w.file)?.id ?? activeId;
    }
  }
  // Nombre y color: a cada pestaña que se haya podido abrir.
  wanted.forEach((w, i) => {
    const { name, color } = session.tabs[i];
    const tab = w.file ? model.findFile(w.file) : model.tabs.find((t) => t.id === handles[i]?.id);
    if (!tab) return;
    if (name) tab.name = name;
    if (color && /^#[0-9a-f]{6}$/i.test(color)) tab.color = color;
  });
  sortRestored(model, order, wanted.map((w) => w.file));
  if (model.tabs.length === 0) return false;
  tabs.select(activeId ?? model.tabs[0].id);
  return true;
}

// Devuelve las pestañas restauradas al orden de la sesión guardada (terminales y archivos).
function sortRestored(model: TabsModel, order: string[], files: (string | null)[]): void {
  const pos = (t: (typeof model.tabs)[number]): number => {
    if (t.file !== undefined) {
      return files.findIndex((f) => f !== null && f.toLowerCase() === t.file!.toLowerCase());
    }
    return order.indexOf(`t${t.id}`);
  };
  const sorted = [...model.tabs].sort((a, b) => pos(a) - pos(b));
  sorted.forEach((t, i) => model.move(t.id, i));
}
