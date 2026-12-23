// El historial de PSReadLine en memoria, compartido por todas las pestañas. Se lee solo
// lo nuevo cuando sale un prompt (sin sondeos ni vigilantes).
import { invoke } from "@tauri-apps/api/core";
import { parseHistory } from "./suggest";

// Los más antiguos que pasen de aquí se olvidan (para no gastar RAM sin fin).
const MAX_ENTRIES = 50_000;

let path: string | null = null;
let offset = 0;
let continued = false;
let entries: string[] = [];
let reading: Promise<void> | null = null;

export const historyEntries = (): readonly string[] => entries;

// La ruta la dice la integración de PowerShell al abrirse.
export function setHistoryPath(next: string): void {
  if (next && next !== path) {
    path = next;
    offset = 0;
    continued = false;
    entries = [];
  }
  void refreshHistory();
}

export function refreshHistory(): Promise<void> {
  const file = path;
  if (!file) return Promise.resolve();
  reading ??= invoke<{ text: string; offset: number; reset: boolean }>("history_read", { path: file, offset })
    .then((chunk) => {
      if (file !== path) return;
      if (chunk.reset) {
        entries = [];
        continued = false;
      }
      offset = chunk.offset;
      if (!chunk.text) return;
      const parsed = parseHistory(chunk.text, continued);
      continued = parsed.continued;
      for (const e of parsed.entries) entries.push(e);
      if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
    })
    .catch((e) => console.warn("[kuro] no se pudo leer el historial", e))
    .finally(() => {
      reading = null;
    });
  return reading;
}
