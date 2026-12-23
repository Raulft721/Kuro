// Aviso de que un archivo abierto en una pestaña de `ver` cambió en disco (lo vigila Rust
// por eventos). Devuelve la función que deja de vigilar.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { sameFile } from "./paths";

export function watchFile(path: string, onChange: () => void): () => void {
  let off: (() => void) | null = null;
  let closed = false;
  void listen<string>("kuro-file-changed", (e) => {
    if (sameFile(e.payload, path)) onChange();
  }).then((un) => (closed ? un() : (off = un)));
  void invoke("file_watch", { path });
  return () => {
    closed = true;
    off?.();
    void invoke("file_unwatch", { path });
  };
}

// Ejecuta `task` de una en una: si llegan avisos mientras corre, repite una vez al acabar.
export function serialize(task: () => Promise<void>): () => void {
  let running = false;
  let again = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await task();
      } while (again);
    } finally {
      running = false;
    }
  };
  return () => void run();
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
