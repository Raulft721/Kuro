// Lógica de las sugerencias en gris: del historial de PSReadLine y de las
// carpetas y archivos que existen. Sin xterm ni Tauri, para poder probarla: el dibujo y
// las teclas están en `suggestView.ts`.
import { resolvePath } from "../files/paths";
import type { ShellKind } from "../tabs/model";

export interface Suggestion {
  ghost: string; // lo que se enseña en gris detrás del cursor
  erase: number; // caracteres ya escritos que hay que borrar al aceptar (para poner comillas)
  insert: string; // lo que se manda a la shell al aceptar
}

export interface SuggestFs {
  complete(dir: string, prefix: string, dirsOnly: boolean): Promise<{ name: string; isDir: boolean } | null>;
  kind(path: string): Promise<"file" | "dir" | "none">;
}

export interface SuggestContext {
  shell: ShellKind;
  cwd: string | null;
  history: readonly string[]; // del más antiguo al más reciente
}

// Sugerencias de `cd` del historial que se comprueban antes de pasar a las rutas.
const MAX_CD_CHECKS = 5;

const DIR_COMMANDS = {
  cmd: ["cd", "chdir", "pushd", "rd", "rmdir"],
  powershell: ["cd", "chdir", "sl", "set-location", "pushd", "push-location"],
};

const isCmd = (shell: ShellKind) => shell === "cmd";

const dirCommands = (shell: ShellKind) => (isCmd(shell) ? DIR_COMMANDS.cmd : DIR_COMMANDS.powershell);

// ---- Historial ----

// Comandos de un trozo del archivo de PSReadLine. Un comando de varias líneas lleva
// cada línea terminada en un acento grave: esos no se sugieren. `continued` dice si el
// trozo anterior acabó a medias de uno.
export function parseHistory(text: string, continued = false): { entries: string[]; continued: boolean } {
  const entries: string[] = [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    const more = line.endsWith("`");
    const entry = line.trimEnd();
    // Con tabuladores u otros controles no se puede reenviar tal cual a la shell.
    if (!continued && !more && entry && !/[\x00-\x1f\x7f]/.test(entry)) entries.push(entry);
    continued = more;
  }
  return { entries, continued };
}

// Comandos que empiezan por `line` (sin distinguir mayúsculas), del más reciente al más
// antiguo, sin repetir y como mucho `max`.
export function historyMatches(history: readonly string[], line: string, max: number): string[] {
  const wanted = line.toLowerCase();
  const out: string[] = [];
  for (let i = history.length - 1; i >= 0 && out.length < max; i--) {
    const e = history[i];
    if (e.length > line.length && e.slice(0, line.length).toLowerCase() === wanted && !out.includes(e)) {
      out.push(e);
    }
  }
  return out;
}

// ---- Rutas ----

export interface LastWord {
  command: string; // primera palabra del comando
  words: number; // palabras del comando, contando esta
  start: number; // dónde empieza en la línea
  value: string; // sin comillas
  quote: string | null; // comilla abierta y sin cerrar
}

// La última palabra de la línea (la que se está escribiendo), o null si no hay ninguna.
export function lastWord(line: string, shell: ShellKind): LastWord | null {
  const quotes = isCmd(shell) ? '"' : "\"'";
  const separators = isCmd(shell) ? "&|" : ";|";
  let command = "";
  let words = 0;
  let start = -1;
  let value = "";
  let quote: string | null = null;
  const end = () => {
    if (start >= 0 && words === 1) command = value;
    start = -1;
    value = "";
  };
  const begin = (i: number) => {
    if (start < 0) {
      start = i;
      words++;
    }
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch !== quote) value += ch;
      else if (line[i + 1] === quote) value += line[i++]; // comilla doblada
      else quote = null;
    } else if (quotes.includes(ch)) {
      begin(i);
      quote = ch;
    } else if (ch === " " || ch === "\t") {
      end();
    } else if (separators.includes(ch)) {
      end();
      words = 0;
      command = "";
    } else {
      begin(i);
      value += ch;
    }
  }
  if (start < 0) return null;
  return { command: words === 1 ? value : command, words, start, value, quote };
}

interface PathQuery {
  word: LastWord;
  dirPart: string; // lo escrito hasta la última barra, incluida
  prefix: string; // el nombre a medias
  dir: string; // carpeta donde buscar
  dirsOnly: boolean;
}

// Qué ruta se está escribiendo, si la última palabra lo parece.
export function pathQuery(line: string, shell: ShellKind, cwd: string | null): PathQuery | null {
  const word = lastWord(line, shell);
  if (!word || word.words < 2) return null;
  const { value } = word;
  // Opciones, variables y comodines no son rutas a medias.
  if (value.startsWith("-") || /[$%*?]/.test(value)) return null;
  if (isCmd(shell) && (value.startsWith("/") || value.startsWith("~"))) return null;
  // Una ruta de red sin el recurso entero (`\\servidor`) no es una carpeta de la unidad actual.
  if (/^[\\/]{2}/.test(value) && !/^[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]/.test(value)) return null;
  const slash = Math.max(value.lastIndexOf("\\"), value.lastIndexOf("/"));
  const dirPart = value.slice(0, slash + 1);
  const prefix = value.slice(slash + 1);
  if (!prefix || prefix === "." || prefix === ".." || prefix.includes(":")) return null;
  const dir = dirPart.startsWith("~") ? dirPart : resolvePath(cwd, dirPart || ".");
  if (dir === null) return null;
  return { word, dirPart, prefix, dir, dirsOnly: dirCommands(shell).includes(word.command.toLowerCase()) };
}

// PowerShell trata las comillas tipográficas como las rectas: un nombre de carpeta que las
// lleve no puede cerrar la cadena.
const PS_SINGLE = /['\u2018\u2019\u201a\u201b]/g;
const PS_IN_DOUBLE = /["\u201c\u201d\u201e$`]/;

// Lo que se enseña y lo que se manda para completar la palabra con `name`.
export function pathSuggestion(
  line: string,
  q: PathQuery,
  name: string,
  isDir: boolean,
  shell: ShellKind,
): Suggestion | null {
  const sep = q.dirPart.includes("/") && !q.dirPart.includes("\\") ? "/" : "\\";
  const tail = isDir ? sep : "";
  const rest = name.slice(q.prefix.length) + tail;
  if (!rest) return null;
  const full = q.dirPart + name + tail;
  const raw = line.slice(q.word.start);
  const { quote } = q.word;
  // Palabra sin comillas, o una sola comilla abierta al principio: basta con añadir.
  const appendable = quote
    ? raw === quote + q.word.value && rest.search(isCmd(shell) ? /"/ : quote === "'" ? PS_SINGLE : PS_IN_DOUBLE) < 0
    : raw === q.word.value &&
      !(isCmd(shell) ? /[\s&()^;,=|<>]/ : /[\s'"`$&(){};,@#|<>\u2018-\u201e]/).test(full);
  if (appendable) return { ghost: rest + (quote ?? ""), erase: 0, insert: rest + (quote ?? "") };
  // Si no, se reescribe la palabra entera entre comillas.
  const quoted = isCmd(shell) ? `"${full}"` : `'${full.replace(PS_SINGLE, "$&$&")}'`;
  return { ghost: rest, erase: raw.length, insert: quoted };
}

// ---- Elegir ----

const append = (rest: string): Suggestion => ({ ghost: rest, erase: 0, insert: rest });

// Un `cd` del historial que apunta a una carpeta que desde aquí no existe no sirve.
async function cdIsValid(entry: string, ctx: SuggestContext, fs: SuggestFs): Promise<boolean> {
  const word = lastWord(entry, ctx.shell);
  if (!word || word.words !== 2 || !dirCommands(ctx.shell).includes(word.command.toLowerCase())) return true;
  // Lo que no sea una sola ruta normal se da por bueno.
  if (/^[-~]|[$%*?]/.test(word.value) || /[;|&]/.test(entry)) return true;
  const path = resolvePath(ctx.cwd, word.value);
  return path === null || (await fs.kind(path)) === "dir";
}

// La sugerencia para la línea `line`: primero el historial (el más reciente) y, si no hay,
// la primera ruta que exista. En cmd solo rutas.
export async function suggest(line: string, ctx: SuggestContext, fs: SuggestFs): Promise<Suggestion | null> {
  if (!line.trim()) return null;
  if (!isCmd(ctx.shell)) {
    for (const entry of historyMatches(ctx.history, line, MAX_CD_CHECKS)) {
      if (await cdIsValid(entry, ctx, fs)) return append(entry.slice(line.length));
    }
  }
  const q = pathQuery(line, ctx.shell, ctx.cwd);
  if (!q) return null;
  const match = await fs.complete(q.dir, q.prefix, q.dirsOnly);
  return match ? pathSuggestion(line, q, match.name, match.isDir, ctx.shell) : null;
}

// ---- Entrada ----

export type InputKind =
  | "type" // texto escrito o borrado: se puede sugerir
  | "enter" // se manda la línea
  | "mute" // flechas, Tab, Ctrl+algo…: sin sugerencia hasta que se vuelva a escribir
  | "ignore"; // respuestas de xterm a la shell, no son del teclado

export function classifyInput(data: string): InputKind {
  // Posición del cursor, foco y atributos del terminal.
  if (/^\x1b(\[\??[\d;]*R|\[[IO]|\[[?>][\d;]*c|\][^\x07\x1b]*(\x07|\x1b\\))$/.test(data)) return "ignore";
  if (data.includes("\r")) return "enter";
  // `\x7f` y `\b` son borrar.
  return /^[^\x00-\x07\x09-\x1f]+$/.test(data) ? "type" : "mute";
}
