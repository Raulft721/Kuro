// Búsqueda difusa de la paleta, sin librería ni DOM.

// Minúsculas y sin acentos, letra a letra para que las posiciones no se muevan.
export function fold(text: string): string {
  return Array.from(text, (ch) => ch.normalize("NFD")[0].toLowerCase()).join("");
}

const isWordStart = (text: string, i: number) => i === 0 || /[\s\\/:._\-(]/.test(text[i - 1]);

// Las letras de `word` en orden dentro de `text`, empezando en `from`; null si no están.
// Puntúa que vayan seguidas y que caigan en principio de palabra.
function scoreFrom(word: string, text: string, from: number): number | null {
  let score = 0;
  let last = from - 1;
  for (let i = 0; i < word.length; i++) {
    const pos = i === 0 ? from : text.indexOf(word[i], last + 1);
    if (pos < 0) return null;
    if (i > 0 && pos === last + 1) score += 8;
    else if (isWordStart(text, pos)) score += 6;
    else score -= Math.min(pos - last - 1, 5);
    last = pos;
  }
  return score;
}

// Una palabra contra un texto ya pasado por `fold`. El trozo exacto gana a las letras sueltas.
function scoreWord(word: string, text: string): number | null {
  const at = text.indexOf(word);
  if (at >= 0) return 1000 + (isWordStart(text, at) ? 100 : 0) - Math.min(at, 50) - Math.min(text.length, 100) / 10;
  let best: number | null = null;
  for (let from = text.indexOf(word[0]); from >= 0; from = text.indexOf(word[0], from + 1)) {
    const s = scoreFrom(word, text, from);
    if (s !== null && (best === null || s > best)) best = s;
  }
  return best;
}

// Puntos de `query` contra un nombre y unos textos de apoyo (rutas), o null si no encaja.
// En los de apoyo solo vale el trozo exacto: con letras sueltas casi cualquier ruta encajaría.
export function score(query: string, name: string, extra: string[] = []): number | null {
  const main = fold(name);
  const others = extra.map(fold);
  let total = 0;
  for (const word of fold(query).split(/\s+/).filter(Boolean)) {
    const inName = scoreWord(word, main);
    const inExtra = others.some((t) => t.includes(word)) ? 500 : null;
    if (inName === null && inExtra === null) return null;
    total += Math.max(inName ?? -Infinity, inExtra ?? -Infinity);
  }
  return total;
}

// Los elementos que encajan, del mejor al peor; a igualdad (o sin texto), en su orden.
export function rank<T extends { label: string; keywords?: string[] }>(items: T[], query: string): T[] {
  return items
    .map((item) => ({ item, s: score(query, item.label, item.keywords) }))
    .filter((r): r is { item: T; s: number } => r.s !== null)
    .sort((a, b) => b.s - a.s)
    .map((r) => r.item);
}
