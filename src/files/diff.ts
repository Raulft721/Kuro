// Diferencias por líneas (algoritmo de Myers, sin librerías) para las barritas de cambios.
// Sin DOM, para poder probarlo.

export interface LineMarks {
  // Líneas (desde 0, del texto nuevo) que no estaban.
  added: Set<number>;
  // Líneas que ya estaban pero con otro contenido.
  changed: Set<number>;
  // Posiciones del texto nuevo donde se borraron líneas: `p` es "justo antes de la línea p"
  // (`p` igual al número de líneas: al final).
  deleted: Set<number>;
}

// Más ediciones que esto: no se busca el mínimo y se marca todo el trozo como cambiado.
const MAX_D = 1500;

type Op = 0 | 1 | 2; // igual, borrada de `a`, añadida de `b`
const EQ = 0;
const DEL = 1;
const INS = 2;

// Ediciones mínimas entre `a` y `b` (en orden) o null si hay demasiadas.
function myers(a: string[], b: string[]): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return new Array<Op>(m).fill(INS);
  if (m === 0) return new Array<Op>(n).fill(DEL);
  const dmax = Math.min(n + m, MAX_D);
  const off = dmax + 1;
  const v = new Int32Array(2 * dmax + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= dmax && found < 0; d++) {
    // Foto de `v` antes de esta ronda: solo las diagonales que importan.
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const t = trace[d];
    const at = (k: number) => t[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(EQ);
      x--;
      y--;
    }
    ops.push(x === prevX ? INS : DEL);
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push(EQ);
    x--;
    y--;
  }
  return ops.reverse();
}

// Marcas de cambios de `oldLines` a `newLines`. `offset`: líneas iguales que ya se quitaron de delante.
export function diffLines(oldLines: string[], newLines: string[], offset = 0): LineMarks {
  const marks: LineMarks = { added: new Set(), changed: new Set(), deleted: new Set() };
  let start = 0;
  const min = Math.min(oldLines.length, newLines.length);
  while (start < min && oldLines[start] === newLines[start]) start++;
  let endOld = oldLines.length;
  let endNew = newLines.length;
  while (endOld > start && endNew > start && oldLines[endOld - 1] === newLines[endNew - 1]) {
    endOld--;
    endNew--;
  }
  const a = oldLines.slice(start, endOld);
  const b = newLines.slice(start, endNew);
  if (a.length === 0 && b.length === 0) return marks;

  // Si hay demasiadas ediciones: el trozo entero cuenta como un único cambio.
  const ops = myers(a, b) ?? [...new Array<Op>(a.length).fill(DEL), ...new Array<Op>(b.length).fill(INS)];

  let pos = offset + start; // posición en el texto nuevo
  let i = 0;
  while (i < ops.length) {
    if (ops[i] === EQ) {
      pos++;
      i++;
      continue;
    }
    let del = 0;
    let ins = 0;
    while (i < ops.length && ops[i] !== EQ) {
      if (ops[i] === DEL) del++;
      else ins++;
      i++;
    }
    const both = Math.min(del, ins);
    for (let j = 0; j < both; j++) marks.changed.add(pos + j);
    for (let j = both; j < ins; j++) marks.added.add(pos + j);
    if (del > ins) marks.deleted.add(pos + ins);
    pos += ins;
  }
  return marks;
}

const STEP = 64 * 1024;

// Letras iguales al principio y al final. Por bloques: comparar trozos es mucho más rápido.
function commonStart(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i + STEP <= n && a.slice(i, i + STEP) === b.slice(i, i + STEP)) i += STEP;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}
function commonEnd(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  const cut = (s: string, i: number) => s.slice(s.length - i - STEP, s.length - i);
  let i = 0;
  while (i + STEP <= n && cut(a, i) === cut(b, i)) i += STEP;
  while (i < n && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)) i++;
  return i;
}

// Lo mismo para textos con `\n`. Aparta lo igual del principio y del final sin partirlo en
// líneas: con un archivo grande, al teclear solo se comparan las pocas que cambian.
export function diffText(oldText: string, newText: string): LineMarks {
  if (oldText === newText) return { added: new Set(), changed: new Set(), deleted: new Set() };
  const same = commonStart(oldText, newText);
  // Uno es el principio del otro: su última línea también puede ser igual. Sin atajo.
  if (same === oldText.length || same === newText.length) return diffLines(oldText.split("\n"), newText.split("\n"));
  const start = same ? newText.lastIndexOf("\n", same - 1) + 1 : 0;
  let offset = 0;
  for (let i = newText.indexOf("\n"); i >= 0 && i < start; i = newText.indexOf("\n", i + 1)) offset++;
  let a = oldText.slice(start);
  let b = newText.slice(start);
  const end = commonEnd(a, b);
  const cut = a.indexOf("\n", a.length - end); // el salto que va delante de las líneas iguales
  if (end && cut >= 0) {
    b = b.slice(0, b.length - (a.length - cut));
    a = a.slice(0, cut);
  }
  return diffLines(a.split("\n"), b.split("\n"), offset);
}

export const hasMarks = (m: LineMarks): boolean => m.added.size + m.changed.size + m.deleted.size > 0;
