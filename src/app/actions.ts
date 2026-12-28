// Registro único de acciones de Kuro: nombre, atajo y función. Lo usan los atajos de teclado
// (`main.ts`) y la paleta de comandos, para que no haya dos listas. Sin DOM.
import { SHELL_NAMES, type ShellKind } from "../tabs/model";
import { isFind, zoomAction } from "../terminal/keys";

export interface KeyLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export interface Action {
  id: string;
  name: string;
  shortcut?: string; // tal como se enseña
  matches?(e: KeyLike): boolean;
  run(): void;
  // Si no se puede hacer ahora, no sale en la paleta y su atajo se deja pasar.
  enabled?(): boolean;
  once?: boolean; // mantener la tecla pulsada no la repite
  hidden?: boolean; // solo atajo: no sale en la paleta
}

// Lo que las acciones le piden al resto de la app.
export interface ActionHost {
  newTab(shell: ShellKind | null): void; // null: la shell por defecto
  closeTab(): void;
  reopenTab(): void;
  canReopen(): boolean;
  cycle(step: 1 | -1): void;
  goTo(digit: number): void;
  toggleGrid(): void;
  zoom(step: 1 | -1 | "reset"): void;
  toggleWrap(): void;
  canWrap(): boolean;
  refresh(): void;
  canRefresh(): boolean;
  editTab(): void;
  showChanges(): void;
  find(): void;
  canFind(): boolean;
  openConfig(): void;
  installHook(): void;
  uninstallHook(): void;
  togglePalette(): void;
}

export interface ActionOptions {
  shells?: ShellKind[]; // una acción "nueva pestaña" por cada una
  hookInstalled?: boolean;
}

// `Ctrl` (+ `Shift`) y la tecla física, para no depender de mayúsculas ni de la distribución.
const ctrl =
  (code: string, shift = false) =>
  (e: KeyLike): boolean =>
    e.ctrlKey && !e.altKey && !e.metaKey && e.shiftKey === shift && e.code === code;

// También por `key`: WebView2 se guía por ella, y las teclas simuladas (escritorio remoto,
// programas de macros) pueden llegar sin `code`.
const isF5 = (e: KeyLike): boolean => e.code === "F5" || e.key === "F5";

// Teclas con las que WebView2 recarga la página: eso cierra y vuelve a abrir todas las pestañas.
export function isPageReload(e: KeyLike): boolean {
  if (e.altKey || e.metaKey) return false;
  return isF5(e) || e.key === "BrowserRefresh" || (e.ctrlKey && (e.code === "KeyR" || e.key.toLowerCase() === "r"));
}

export function buildActions(host: ActionHost, { shells = [], hookInstalled = false }: ActionOptions = {}): Action[] {
  const zoom = (step: 1 | -1 | "reset", name: string, shortcut: string): Action => ({
    id: `zoom-${step}`,
    name,
    shortcut,
    matches: (e) => zoomAction(e) === step,
    run: () => host.zoom(step),
  });
  return [
    { id: "new", name: "Nueva pestaña", shortcut: "Ctrl+T", matches: ctrl("KeyT"), once: true, run: () => host.newTab(null) },
    ...shells.map((s): Action => ({ id: `new-${s}`, name: `Nueva pestaña: ${SHELL_NAMES[s]}`, run: () => host.newTab(s) })),
    { id: "close", name: "Cerrar pestaña", shortcut: "Ctrl+W", matches: ctrl("KeyW"), once: true, run: () => host.closeTab() },
    {
      id: "reopen",
      name: "Reabrir pestaña cerrada",
      shortcut: "Ctrl+Shift+T",
      matches: ctrl("KeyT", true),
      once: true,
      // El atajo se queda con la tecla aunque no haya nada que reabrir: solo se esconde.
      hidden: !host.canReopen(),
      run: () => host.reopenTab(),
    },
    { id: "grid", name: "Cuadrícula: ver las pestañas a la vez", shortcut: "Ctrl+Shift+G", matches: ctrl("KeyG", true), once: true, run: () => host.toggleGrid() },
    { id: "next", name: "Pestaña siguiente", shortcut: "Ctrl+Tab", matches: ctrl("Tab"), run: () => host.cycle(1) },
    { id: "prev", name: "Pestaña anterior", shortcut: "Ctrl+Shift+Tab", matches: ctrl("Tab", true), run: () => host.cycle(-1) },
    { id: "find", name: "Buscar", shortcut: "Ctrl+F", matches: isFind, enabled: () => host.canFind(), run: () => host.find() },
    {
      id: "wrap",
      name: "Ajustar líneas largas",
      shortcut: "Alt+Z",
      matches: (e) => e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.code === "KeyZ",
      once: true,
      enabled: () => host.canWrap(),
      run: () => host.toggleWrap(),
    },
    {
      id: "refresh",
      name: "Volver a leer el archivo",
      shortcut: "F5",
      matches: (e) => isF5(e) && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey,
      once: true,
      enabled: () => host.canRefresh(), // en una terminal, `F5` es del programa
      run: () => host.refresh(),
    },
    { id: "edit-tab", name: "Nombre y color de la pestaña", run: () => host.editTab() },
    { id: "changes", name: "Ver los cambios desde el último commit", run: () => host.showChanges() },
    zoom(1, "Zoom: acercar", "Ctrl++"),
    zoom(-1, "Zoom: alejar", "Ctrl+-"),
    zoom("reset", "Zoom: tamaño normal", "Ctrl+0"),
    { id: "config", name: "Abrir config.json", run: () => host.openConfig() },
    { id: "hook", name: `${hookInstalled ? "Reinstalar" : "Instalar"} el hook de Claude Code`, run: () => host.installHook() },
    { id: "unhook", name: "Quitar el hook de Claude Code", hidden: !hookInstalled, run: () => host.uninstallHook() },
    // Ir a la pestaña N: en la paleta salen las propias pestañas.
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(
      (n): Action => ({ id: `goto-${n}`, name: `Ir a la pestaña ${n}`, matches: ctrl(`Digit${n}`), hidden: true, run: () => host.goTo(n) }),
    ),
    { id: "palette", name: "Paleta de comandos", shortcut: "Ctrl+Shift+P", matches: ctrl("KeyP", true), once: true, hidden: true, run: () => host.togglePalette() },
  ];
}
