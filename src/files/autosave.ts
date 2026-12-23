// Cuándo guardar solo lo que se va escribiendo: al parar un momento y, si no se para, cada
// segundo. Por qué no en cada tecla: cada guardado despierta a los vigilantes (git, recarga).

export interface Autosave {
  // Hubo un cambio.
  touch(): void;
  // Guarda ya lo pendiente (al salir de la pestaña, al cerrar…).
  flush(): Promise<void>;
  cancel(): void;
}

export function createAutosave(save: () => Promise<void>, quietMs = 300, maxMs = 1000): Autosave {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let first = 0; // primer cambio sin guardar (0: no hay)

  const cancel = () => {
    clearTimeout(timer);
    first = 0;
  };
  const flush = () => {
    cancel();
    return save();
  };
  return {
    touch() {
      const now = Date.now();
      first ||= now;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), Math.max(0, Math.min(quietMs, first + maxMs - now)));
    },
    flush,
    cancel,
  };
}
