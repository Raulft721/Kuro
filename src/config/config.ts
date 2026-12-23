// Configuración de Kuro (viene de `config.json` por el backend) y funciones puras para usarla.
import type { ShellKind } from "../tabs/model";

export interface ThemeConfig {
  background: string;
  foreground: string;
  cursor: string;
  selection: string;
  ansi: string[]; // 16 colores: 8 normales y 8 brillantes
}

export interface KuroConfig {
  shell: ShellKind;
  fontFamily: string;
  fontSize: number;
  theme: ThemeConfig;
  phaseIndicator: boolean;
  historyLimit: number;
  wordWrap: boolean; // partir las líneas largas en los archivos (`Alt+Z`)
}

export interface ConfigReply {
  config: KuroConfig;
  warning: string | null;
}

export const MIN_FONT = 6;
export const MAX_FONT = 72;
export const DEFAULT_FONT = 14;

// Tema de xterm a partir del de la configuración.
export function xtermTheme(t: ThemeConfig) {
  const a = t.ansi;
  return {
    background: t.background,
    foreground: t.foreground,
    cursor: t.cursor,
    cursorAccent: t.background,
    selectionBackground: t.selection,
    black: a[0],
    red: a[1],
    green: a[2],
    yellow: a[3],
    blue: a[4],
    magenta: a[5],
    cyan: a[6],
    white: a[7],
    brightBlack: a[8],
    brightRed: a[9],
    brightGreen: a[10],
    brightYellow: a[11],
    brightBlue: a[12],
    brightMagenta: a[13],
    brightCyan: a[14],
    brightWhite: a[15],
  };
}

// Nuevo tamaño de fuente tras un paso de zoom (o `reset`), siempre dentro de los límites.
export function zoomedSize(current: number, step: 1 | -1 | "reset", base = DEFAULT_FONT): number {
  if (step === "reset") return base;
  return Math.max(MIN_FONT, Math.min(MAX_FONT, current + step));
}
