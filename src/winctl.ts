// Botones de ventana (minimizar, maximizar, cerrar) para la barra superior sin marco.
import { getCurrentWindow } from "@tauri-apps/api/window";

const ICONS = {
  min: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor"/></svg>',
  max: '<svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor"/></svg>',
  restore:
    '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" fill="none" stroke="currentColor"/></svg>',
  close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor"/></svg>',
};

export function mountWindowControls(root: HTMLElement): void {
  const win = getCurrentWindow();
  const box = document.createElement("div");
  box.className = "win-controls";
  const make = (cls: string, icon: string, title: string, fn: () => void) => {
    const b = document.createElement("button");
    b.className = cls;
    b.innerHTML = icon;
    b.title = title;
    b.tabIndex = -1; // el teclado sigue en la terminal
    b.onclick = fn;
    box.append(b);
    return b;
  };
  make("win-min", ICONS.min, "Minimizar", () => void win.minimize());
  const max = make("win-max", ICONS.max, "Maximizar", () => void win.toggleMaximize());
  make("win-close", ICONS.close, "Cerrar", () => void win.close());
  root.append(box);

  // El icono cambia según esté maximizada; se actualiza solo al cambiar el tamaño (sin sondeos).
  const sync = async () => {
    const m = await win.isMaximized();
    max.innerHTML = m ? ICONS.restore : ICONS.max;
    max.title = m ? "Restaurar" : "Maximizar";
  };
  void win.onResized(() => void sync());
  void sync();
}
