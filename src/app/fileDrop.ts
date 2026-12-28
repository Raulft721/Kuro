// Archivos soltados desde Windows: sobre una terminal escriben su ruta, sin `Enter`. En cualquier
// otro sitio (pestañas de archivo, barra de pestañas, avisos) no hacen nada.
import { listen, TauriEvent } from "@tauri-apps/api/event";
import { quotePaths } from "../files/paths";
import type { TabsModel } from "../tabs/model";
import type { Tabs } from "./tabs";

interface Drop {
  paths: string[];
  position: { x: number; y: number }; // en píxeles de la pantalla, no de la página
}

export function handleFileDrop(model: TabsModel, tabs: Tabs): void {
  // La terminal que se ve en ese punto; en la cuadrícula vale también su cabecera.
  function terminalAt(x: number, y: number): number | undefined {
    const at = document.elementFromPoint(x, y);
    const head = at?.closest<HTMLElement>(".grid-head");
    const id = head ? Number(head.dataset.id) : [...tabs.terms].find(([, t]) => at && t.el.contains(at))?.[0];
    return id !== undefined && tabs.terms.has(id) ? id : undefined;
  }

  void listen<Drop>(TauriEvent.DRAG_DROP, ({ payload: { paths, position } }) => {
    const id = terminalAt(position.x / devicePixelRatio, position.y / devicePixelRatio);
    if (id === undefined || paths.length === 0) return;
    const tab = model.tabs.find((t) => t.id === id);
    const powershell = tab?.shell !== "cmd" && !tab?.claude;
    tabs.select(id);
    tabs.terms.get(id)?.paste(quotePaths(paths, powershell));
  });
}
