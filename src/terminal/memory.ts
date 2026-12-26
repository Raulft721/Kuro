// Devuelve a Windows la memoria que deja una salida larga. V8 no la suelta por su cuenta
// mientras la página está quieta, y Kuro se quedaba con más de 100 MB de sobra.
// `gc` existe porque `additionalBrowserArgs` (tauri.conf.json) lleva `--expose-gc`; en un
// navegador normal no está y esto no hace nada.

type Gc = (options: { type: "major"; execution: "async" }) => Promise<void>;

const WORTH = 512 * 1024; // con menos salida que esto no merece la pena
const QUIET_MS = 1500; // se espera a que la shell se calle, para no dar tirones
// Un comando acabado redibuja la pantalla varias veces, y eso deja restos aunque saque poco
// texto: cuenta como si fuera esto. Teclear no pasa por aquí: no provoca limpiezas.
export const COMMAND_WEIGHT = 48 * 1024;
// Si la shell no se calla (muchos comandos seguidos, una salida larga), no se espera más: lo que
// se amontona hasta el pico ya no vuelve a Windows aunque luego se limpie.
const BUSY = 1024 * 1024;
const BUSY_MS = 500; // entre dos limpiezas sin calma

// Devuelve la función a la que se avisa de cada trozo de salida (con su tamaño) y de cada
// comando acabado (con `COMMAND_WEIGHT`). No hay sondeos: el reloj solo se pone en marcha cuando
// se ha juntado bastante.
export function createTrimmer(
  gc: Gc | undefined = (globalThis as { gc?: Gc }).gc,
  now: () => number = () => performance.now(),
): (size: number) => void {
  let pending = 0;
  let last = 0;
  let cleaned = -Infinity;
  let waiting = false;

  const clean = () => {
    pending = 0;
    cleaned = now();
    void gc?.({ type: "major", execution: "async" });
  };
  const check = () => {
    const quiet = now() - last;
    if (quiet < QUIET_MS) return void setTimeout(check, QUIET_MS - quiet);
    waiting = false;
    if (pending >= WORTH) clean();
  };

  return (size) => {
    if (!gc) return;
    pending += size;
    last = now();
    if (pending >= BUSY && last - cleaned >= BUSY_MS) clean();
    if (waiting || pending < WORTH) return;
    waiting = true;
    setTimeout(check, QUIET_MS);
  };
}

// Uno para todas las terminales: la memoria de la página es la misma.
export const noteOutput = createTrimmer();
