// Devuelve a Windows la memoria que deja una salida larga. V8 no la suelta por su cuenta
// mientras la página está quieta, y Kuro se quedaba con más de 100 MB de sobra.
// `gc` existe porque `additionalBrowserArgs` (tauri.conf.json) lleva `--expose-gc`; en un
// navegador normal no está y esto no hace nada.

type Gc = (options: { type: "major"; execution: "async" }) => Promise<void>;

const WORTH = 512 * 1024; // con menos salida que esto no merece la pena
const QUIET_MS = 1500; // se espera a que la shell se calle, para no dar tirones

// Devuelve la función a la que se avisa de cada trozo de salida (con su tamaño). No hay
// sondeos: el reloj solo se pone en marcha cuando ha salido bastante texto.
export function createTrimmer(
  gc: Gc | undefined = (globalThis as { gc?: Gc }).gc,
  now: () => number = () => performance.now(),
): (size: number) => void {
  let pending = 0;
  let last = 0;
  let waiting = false;

  const check = () => {
    const quiet = now() - last;
    if (quiet < QUIET_MS) return void setTimeout(check, QUIET_MS - quiet);
    waiting = false;
    pending = 0;
    void gc?.({ type: "major", execution: "async" });
  };

  return (size) => {
    if (!gc) return;
    pending += size;
    last = now();
    if (waiting || pending < WORTH) return;
    waiting = true;
    setTimeout(check, QUIET_MS);
  };
}

// Uno para todas las terminales: la memoria de la página es la misma.
export const noteOutput = createTrimmer();
