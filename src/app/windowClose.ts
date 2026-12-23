// Cierre de la ventana: avisa de lo que se perdería, guarda la sesión y sale.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirmDialog } from "../tabs/confirm";
import type { TabsModel } from "../tabs/model";
import type { SessionSaver } from "./session";
import type { Tabs } from "./tabs";

export function handleWindowClose(model: TabsModel, session: SessionSaver, { terms, views }: Tabs): void {
  let closing = false;
  void listen("kuro-close-requested", async () => {
    if (closing) return;
    closing = true;
    try {
      await Promise.all([...views.values()].map((v) => v.flush()));
      const dirty = [...views.values()].filter((v) => v.isDirty()).length;
      if (dirty > 0) {
        const ok = await confirmDialog(
          dirty === 1
            ? "Hay un archivo con cambios sin guardar. Si cierras Kuro, se perderán."
            : `Hay ${dirty} archivos con cambios sin guardar. Si cierras Kuro, se perderán.`,
          "Cerrar Kuro",
        );
        if (!ok) {
          (terms.get(model.activeId ?? 0) ?? views.get(model.activeId ?? 0))?.focus();
          return;
        }
      }
      const busy = await Promise.all([...terms.keys()].map((id) => invoke<boolean>("pty_busy", { id })));
      const running = busy.filter(Boolean).length;
      if (running > 0) {
        const ok = await confirmDialog(
          running === 1
            ? "Hay un programa en marcha. Si cierras Kuro, se detendrá."
            : `Hay ${running} pestañas con un programa en marcha. Si cierras Kuro, se detendrán.`,
          "Cerrar Kuro",
        );
        if (!ok) {
          terms.get(model.activeId ?? -1)?.focus();
          return;
        }
      }
      await session.save();
      await invoke("app_exit");
    } finally {
      closing = false;
    }
  });
}
