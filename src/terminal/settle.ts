// Agrupa una ráfaga de cambios (arrastrar el borde de la ventana): el primero se atiende al
// momento y los demás, juntos, cuando para. Así un programa como Claude Code repinta su
// pantalla dos veces y no una por cada píxel, que era lo que parpadeaba.
export interface Settler {
  hit(): void;
  cancel(): void;
}

export function createSettler(run: () => void, quietMs = 120): Settler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  return {
    hit() {
      const now = Date.now();
      const alone = now - last >= quietMs;
      last = now;
      clearTimeout(timer);
      if (alone) run();
      else timer = setTimeout(run, quietMs);
    },
    cancel: () => clearTimeout(timer),
  };
}
