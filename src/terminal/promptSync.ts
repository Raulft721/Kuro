// PSReadLine recuerda la fila y la columna donde empezó el prompt. Si la terminal cambia de tamaño
// y vuelve al de antes sin que se teclee nada, no se entera de que el prompt se movió y escribe
// donde estaba: un hueco en blanco entre el prompt y lo tecleado. Por eso, tras un cambio de
// tamaño, delante de lo primero que se teclea va una tecla con la que `kuro.ps1` lo pone al día.
import type { Mark } from "./marks";

export const SYNC_KEY = "\x1b[24;8~"; // Ctrl+Alt+Mayús+F12: ConPTY no traduce F13–F24

export interface PromptSync {
  onMark(mark: Mark): void;
  onResize(): void;
  // Lo que hay que mandar a la shell para teclear `data`.
  input(data: string): string;
}

// `supported`: la shell tiene la integración de PowerShell (cmd coloca bien el prompt solo).
export function createPromptSync(supported: boolean): PromptSync {
  let atPrompt = false; // con un programa en marcha, la tecla le llegaría a él
  let stale = false;
  return {
    onMark(mark) {
      atPrompt = mark.kind === "B";
    },
    onResize() {
      stale = true;
    },
    input(data) {
      if (!supported || !stale || !atPrompt || !data) return data;
      stale = false;
      return SYNC_KEY + data;
    },
  };
}
