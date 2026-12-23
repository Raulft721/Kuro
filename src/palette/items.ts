// Lo que enseña la paleta: las acciones del registro y las pestañas abiertas.
import type { Action } from "../app/actions";
import { tabTitle, type TabsModel } from "../tabs/model";

export interface PaletteItem {
  label: string;
  detail?: string; // en gris, detrás del nombre
  shortcut?: string;
  keywords?: string[]; // también se busca por esto
  run(): void;
}

export function paletteItems(actions: Action[], model: TabsModel, select: (id: number) => void): PaletteItem[] {
  const shown = actions.filter((a) => !a.hidden && (a.enabled?.() ?? true));
  const count = model.tabs.length;
  return [
    ...shown.map((a) => ({ label: a.name, shortcut: a.shortcut, run: () => a.run() })),
    ...model.tabs.map((tab, i) => {
      const where = tab.file ?? tab.cwd ?? "";
      return {
        label: `Pestaña ${i + 1}: ${tabTitle(tab)}`,
        detail: where,
        // `Ctrl+1`…`Ctrl+8` por número; `Ctrl+9` es siempre la última.
        shortcut: i < 8 ? `Ctrl+${i + 1}` : i === count - 1 ? "Ctrl+9" : undefined,
        keywords: where ? [where] : [],
        run: () => select(tab.id),
      };
    }),
  ];
}
