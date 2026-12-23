// Parpadeo del cursor con un reloj. xterm lo hace con una animación CSS, que obliga a
// WebView2 a trabajar en cada fotograma (un 5 % de un núcleo sin hacer nada); así solo se
// redibuja dos veces por segundo, y únicamente en la terminal que tiene el foco.
// El CSS está en `terminal.css`: solo afecta a los cursores que deben parpadear.

const HALF_PERIOD_MS = 530;

export interface CursorBlink {
  // Al escribir, el cursor se queda visible y vuelve a empezar la cuenta.
  onInput(): void;
  dispose(): void;
}

export function attachCursorBlink(container: HTMLElement): CursorBlink {
  let timer: number | null = null;

  const stop = () => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    container.classList.remove("cursor-off");
  };
  const start = () => {
    stop();
    timer = window.setInterval(() => container.classList.toggle("cursor-off"), HALF_PERIOD_MS);
  };
  container.addEventListener("focusin", start);
  container.addEventListener("focusout", stop);

  return {
    onInput() {
      if (timer !== null) start();
    },
    dispose: stop,
  };
}
