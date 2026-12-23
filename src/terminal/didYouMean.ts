// "¿Quisiste decir…?": el comando conocido más parecido al que no existe.

// Distancia de edición (Damerau): borrar, meter, cambiar o intercambiar dos letras
// seguidas cuesta 1. Si se pasa de `max`, devuelve `max + 1`.
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return Math.min(prev[b.length], max + 1);
}

// Cuántos fallos se perdonan según lo largo que sea lo escrito. Con nombres cortos casi
// todo se parece: mejor no proponer nada.
const threshold = (length: number) => (length < 3 ? 0 : length < 6 ? 1 : 2);

// Nombre de comando sin la extensión de ejecutable; null si no sirve como sugerencia.
export function commandName(name: string): string | null {
  const bare = name.replace(/\.(exe|cmd|bat|com|ps1)$/i, "");
  return /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(bare) ? bare : null;
}

// Veces que aparece cada comando (primera palabra) en el historial.
export function usage(history: readonly string[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const line of history) {
    const word = /^\s*([^\s;|&]+)/.exec(line)?.[1].toLowerCase();
    if (word) count.set(word, (count.get(word) ?? 0) + 1);
  }
  return count;
}

// El más parecido a `typed`. A igual distancia gana el que más se usa, el que empieza
// por la misma letra, el que solo tiene letras cambiadas de sitio y el primero por orden
// alfabético. null si no hay nada parecido de verdad.
export function closest(typed: string, commands: Iterable<string>, used: Map<string, number>): string | null {
  const wanted = typed.toLowerCase();
  const max = threshold(wanted.length);
  if (max === 0 || /[\\/]/.test(wanted)) return null;
  const letters = (s: string) => [...s].sort().join("");
  const sorted = letters(wanted);
  let best: { name: string; key: (number | string)[] } | null = null;
  for (const name of commands) {
    const lower = name.toLowerCase();
    if (lower === wanted) return null; // existe: el fallo es otro
    if (lower.length < 2) continue;
    const d = distance(wanted, lower, max);
    if (d > max) continue;
    const sameStart = lower[0] === wanted[0];
    if (d > 1 && !sameStart) continue;
    const key = [d, -(used.get(lower) ?? 0), sameStart ? 0 : 1, letters(lower) === sorted ? 0 : 1, lower];
    if (!best || before(key, best.key)) best = { name, key };
  }
  return best?.name ?? null;
}

function before(a: (number | string)[], b: (number | string)[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

// El mismo comando con `wrong` cambiado por `right` (solo donde va como comando: al
// principio o tras `;`, `|`, `&`, `(` o `{`). null si no se encuentra.
export function correctCommand(command: string, wrong: string, right: string): string | null {
  const escaped = wrong.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[;|&({]\\s*)${escaped}(?=$|[\\s;|&)}])`, "i");
  return re.test(command) ? command.replace(re, (_, before: string) => before + right) : null;
}
