// Lógica de las pestañas, sin DOM: abrir, cerrar, mover, numerar y reabrir.
// El número que ve el usuario es la posición (1, 2, 3…), no el id.

export type ShellKind = "powershell" | "cmd" | "pwsh";

export interface Tab {
  // Terminal: su id en Rust (también KURO_TAB_ID). Archivo (`ver`): un número negativo propio.
  id: number;
  shell: ShellKind;
  cwd: string | null; // última carpeta conocida (en un archivo, la que lo contiene)
  file?: string; // ruta completa si es una pestaña de archivo
  dirty?: boolean; // archivo con cambios sin guardar
  name?: string; // nombre y color que le puso el usuario
  color?: string;
  claude?: boolean; // Claude Code está abierto en ella (no se guarda en la sesión)
}

export interface ClosedTab {
  shell: ShellKind;
  cwd: string | null;
  file?: string;
  index: number; // posición que tenía (0 = la primera)
  text?: string; // lo último que se veía en la terminal
  claude?: string; // comando para seguir la conversación de Claude que tenía
  name?: string;
  color?: string;
}

// Cuántas pestañas cerradas se recuerdan para `Ctrl+Shift+T`.
const MAX_CLOSED = 20;

export class TabsModel {
  tabs: Tab[] = [];
  activeId: number | null = null;
  private closed: ClosedTab[] = [];

  get active(): Tab | null {
    return this.tabs.find((t) => t.id === this.activeId) ?? null;
  }

  // Número (desde 1) de una pestaña, o 0 si no existe.
  numberOf(id: number): number {
    return this.tabs.findIndex((t) => t.id === id) + 1;
  }

  // Abre una pestaña a la derecha de todas y la activa.
  open(tab: Tab): void {
    this.tabs.push(tab);
    this.activeId = tab.id;
  }

  activate(id: number): void {
    if (this.tabs.some((t) => t.id === id)) this.activeId = id;
  }

  // Cierra una pestaña, la apunta para reabrirla y devuelve la que queda activa.
  // Si era la activa pasa a la de su derecha o, si era la última, a la de su izquierda.
  // `extra`: lo que enseñaba la terminal y su Claude, para reabrirla con ello.
  close(id: number, extra: Pick<ClosedTab, "text" | "claude"> = {}): Tab | null {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return this.active;
    const [gone] = this.tabs.splice(i, 1);
    this.closed.push({ shell: gone.shell, cwd: gone.cwd, file: gone.file, name: gone.name, color: gone.color, index: i, ...extra });
    if (this.closed.length > MAX_CLOSED) this.closed.shift();
    if (this.activeId === id) {
      this.activeId = (this.tabs[i] ?? this.tabs[i - 1] ?? null)?.id ?? null;
    }
    return this.active;
  }

  // Datos de la última pestaña cerrada (la saca de la pila), o null.
  takeClosed(): ClosedTab | null {
    return this.closed.pop() ?? null;
  }

  get hasClosed(): boolean {
    return this.closed.length > 0;
  }

  // Mueve una pestaña a la posición `to` (0 = la primera). Los números se recalculan solos.
  move(id: number, to: number): void {
    const from = this.tabs.findIndex((t) => t.id === id);
    if (from < 0) return;
    const target = Math.max(0, Math.min(this.tabs.length - 1, to));
    const [tab] = this.tabs.splice(from, 1);
    this.tabs.splice(target, 0, tab);
  }

  // Intercambia dos pestañas; las demás se quedan donde están.
  swap(a: number, b: number): void {
    const [i, j] = [a, b].map((id) => this.tabs.findIndex((t) => t.id === id));
    if (i < 0 || j < 0) return;
    [this.tabs[i], this.tabs[j]] = [this.tabs[j], this.tabs[i]];
  }

  // Pasa a la siguiente (o anterior) dando la vuelta, saltando las que no cumplan `allowed`;
  // devuelve la activa.
  cycle(step: 1 | -1, allowed: (id: number) => boolean = () => true): Tab | null {
    const n = this.tabs.length;
    if (n === 0) return null;
    const i = this.tabs.findIndex((t) => t.id === this.activeId);
    for (let k = 1; k <= n; k++) {
      const { id } = this.tabs[(i + step * k + n * k) % n];
      if (!allowed(id)) continue;
      this.activeId = id;
      break;
    }
    return this.active;
  }

  // `Ctrl+1`…`Ctrl+8`: la pestaña con ese número; `Ctrl+9`: la última.
  // Si no existe, no hace nada.
  goTo(digit: number): Tab | null {
    const tab = digit === 9 ? this.tabs[this.tabs.length - 1] : this.tabs[digit - 1];
    if (tab) this.activeId = tab.id;
    return this.active;
  }

  // Pestaña de archivo que tiene abierta `path` (misma ruta completa, sin mirar mayúsculas).
  findFile(path: string): Tab | null {
    const key = path.toLowerCase();
    return this.tabs.find((t) => t.file !== undefined && t.file.toLowerCase() === key) ?? null;
  }

  setCwd(id: number, cwd: string): void {
    const t = this.tabs.find((t) => t.id === id);
    if (t) t.cwd = cwd;
  }
}

// Título de la pestaña: el que le puso el usuario o, si no, el automático.
export function tabTitle(tab: Tab): string {
  return tab.name ?? autoTitle(tab);
}

// Título automático: "Claude Code" mientras esté abierto y, si no, el del sitio.
export function autoTitle(tab: Tab): string {
  return tab.claude ? "Claude Code" : placeTitle(tab);
}

// El nombre del archivo, la carpeta actual o, si no se sabe, el nombre de la shell.
export function placeTitle(tab: Tab): string {
  if (tab.file !== undefined) return tab.file.slice(tab.file.lastIndexOf("\\") + 1);
  if (tab.cwd) {
    const trimmed = tab.cwd.replace(/[\\/]+$/, "");
    const name = trimmed.slice(Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/")) + 1);
    // Una unidad (`C:`) se muestra como `C:\`.
    return /^[A-Za-z]:$/.test(name) ? `${name}\\` : name || tab.cwd;
  }
  return SHELL_NAMES[tab.shell];
}

export const SHELL_NAMES: Record<ShellKind, string> = {
  powershell: "PowerShell",
  cmd: "cmd",
  pwsh: "PowerShell 7",
};
