// Arranque: crea las piezas de la interfaz, las une y atiende los atajos.
import { invoke } from "@tauri-apps/api/core";
import { buildActions, isPageReload, type ActionHost } from "./app/actions";
import { handleFileDrop } from "./app/fileDrop";
import { createPrompt } from "./app/prompt";
import { createSessionSaver, restoreSession } from "./app/session";
import { createSettings } from "./app/settings";
import { createTabs, type Tabs } from "./app/tabs";
import { handleWindowClose } from "./app/windowClose";
import { createChangesPanel } from "./changes/panel";
import { createClaude } from "./claude/claude";
import { fileKind } from "./files/paths";
import { createPalette } from "./palette/palette";
import { paletteItems } from "./palette/items";
import { editTab } from "./tabs/editTab";
import { autoTitle, TabsModel } from "./tabs/model";
import { TabBar } from "./tabs/tabbar";
import { SearchBar, type Searchable } from "./terminal/searchbar";
import { mountWindowControls } from "./winctl";
import "./styles/main.css";

const host = document.getElementById("terminals")!;
const tabbarEl = document.getElementById("tabbar")!;
const model = new TabsModel();
// Carpeta de la pestaña activa: las nuevas se abren ahí.
const currentCwd = () => model.active?.cwd ?? null;

// Las piezas se necesitan unas a otras: `tabs` se crea la última y las demás solo la usan
// en sus avisos, cuando ya existe.
let tabs: Tabs;

const settings = createSettings({
  onApply: (config) => {
    for (const t of tabs.terms.values()) t.applyConfig(config);
    for (const v of tabs.views.values()) v.applyConfig(config);
  },
  onReloaded: () => prompt.refresh(),
});
const session = createSessionSaver(model);
const claude = createClaude({
  model,
  onChange: () => {
    bar.render();
    prompt.render();
  },
  onOpenTab: (id) => tabs.select(id),
});
const bar = new TabBar(tabbarEl, model, {
  onSelect: (id) => tabs.select(id),
  onClose: (id) => void tabs.closeTab(id, true),
  onMove: (id, to) => {
    model.move(id, to);
    session.schedule();
  },
  onNew: (shell) => void tabs.openTab(shell ?? settings.defaultShell, currentCwd()),
  availableShells: settings.availableShells,
  claudeState: (id) => claude.stateOf(id),
  onGrid: () => tabs.toggleGrid(),
  onEdit: (id, anchor) => editLook(id, anchor),
  onRender: () => {
    bar.setGrid(tabs.gridOpen);
    tabs.syncGrid();
  },
});
mountWindowControls(tabbarEl);
const prompt = createPrompt({
  el: document.getElementById("promptbar")!,
  model,
  settings,
  claude,
  tabs: () => tabs,
  onChanges: (cwd) => void changes.open(cwd),
});
const changes = createChangesPanel((path) => void tabs.openFile(path));
// Dónde busca `Ctrl+F`: la terminal o el archivo de texto (las imágenes y los PDF no).
function searchable(id: number): Searchable | undefined {
  const view = tabs.views.get(id);
  return tabs.terms.get(id) ?? (view?.find ? (view as Searchable) : undefined);
}
const search = new SearchBar(host, () => (model.activeId === null ? undefined : searchable(model.activeId)));
tabs = createTabs({ host, model, settings, session, claude, bar, prompt, search });
handleWindowClose(model, session, tabs);
handleFileDrop(model, tabs);

// Nombre y color de una pestaña: se ven y se guardan al momento.
function editLook(id: number, anchor: HTMLElement): void {
  const tab = model.tabs.find((t) => t.id === id);
  if (!tab) return;
  editTab(anchor, { name: tab.name, color: tab.color }, autoTitle(tab), ({ name, color }) => {
    tab.name = name;
    tab.color = color;
    bar.render();
    session.schedule();
  });
}

// ---- Acciones, atajos y paleta ----
const palette = createPalette();
const actionHost: ActionHost = {
  newTab: (shell) => void tabs.openTab(shell ?? settings.defaultShell, currentCwd()),
  closeTab: () => {
    if (model.activeId !== null) void tabs.closeTab(model.activeId, true);
  },
  reopenTab: () => {
    void tabs.reopen();
  },
  canReopen: () => model.hasClosed,
  cycle: (step) => {
    if (model.cycle(step, (id) => tabs.isReachable(id))) tabs.select(model.activeId!);
  },
  goTo: (digit) => {
    if (model.goTo(digit)) tabs.select(model.activeId!);
  },
  toggleGrid: () => tabs.toggleGrid(),
  zoom: (step) => settings.zoom(step),
  toggleWrap: () => settings.toggleWrap(),
  canWrap: () => model.active?.file !== undefined && !["image", "pdf"].includes(fileKind(model.active.file)),
  refresh: () => void (model.activeId !== null && tabs.views.get(model.activeId)?.reload()),
  canRefresh: () => model.activeId !== null && tabs.views.has(model.activeId),
  canFind: () => model.activeId !== null && searchable(model.activeId) !== undefined,
  editTab: () => {
    const anchor = model.activeId === null ? undefined : bar.tabElement(model.activeId);
    if (anchor) editLook(model.activeId!, anchor);
  },
  showChanges: () => void (model.active?.cwd && changes.open(model.active.cwd)),
  find: () => search.open(),
  openConfig: () => void invoke<string>("config_path").then((p) => tabs.openFile(p)),
  installHook: () => void claude.installHook(),
  uninstallHook: () => void claude.uninstallHook(),
  togglePalette: () => void togglePalette(),
};
const shortcuts = buildActions(actionHost);

async function togglePalette(): Promise<void> {
  if (palette.isOpen) return palette.close();
  bar.closeMenu();
  const [shells, hookInstalled] = await Promise.all([settings.availableShells(), claude.hookInstalled()]);
  if (palette.isOpen) return;
  const actions = buildActions(actionHost, { shells, hookInstalled });
  palette.open(paletteItems(actions, model, (id) => tabs.select(id)));
}

// Los atajos se cogen en la fase de captura, antes que xterm: no llegan a la shell.
document.addEventListener(
  "keydown",
  (e) => {
    if (isPageReload(e)) e.preventDefault(); // la tecla sigue: `Ctrl+R` y `F5` llegan a la shell
    if (changes.isOpen) return; // el panel de cambios tapa todo y atiende sus teclas
    const action = shortcuts.find((a) => a.matches?.(e));
    if (!action || (action.enabled && !action.enabled())) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && action.once) return;
    // Con la paleta abierta solo vale su propio atajo; y sobre un aviso no se abre.
    if (action.id === "palette" ? document.querySelector(".dialog-overlay") : palette.isOpen) return;
    action.run();
  },
  true,
);

// Arranque: configuración, pestañas de la sesión anterior (o una nueva) y aviso de listo.
settings
  .load()
  .then(async () => {
    if (!(await restoreSession(model, settings, tabs, prompt))) await tabs.openTab(settings.defaultShell, null, undefined, 0);
    if (model.tabs.length === 0) throw new Error("no se abrió ninguna pestaña");
    return invoke("app_ready");
  })
  .catch((err) => {
    host.textContent = `No se pudo abrir la terminal: ${err}`;
  });
