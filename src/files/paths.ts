// Rutas de los archivos de `ver`: resolver, comparar y nombrar. Sin DOM, para poder probarlo.

// Quita las comillas que rodean un argumento (`"mi archivo.md"` o `'a.md'`).
export function unquote(arg: string): string {
  const s = arg.trim();
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
    return s.slice(1, -1);
  }
  return s;
}

// Ruta completa de Windows de `arg` respecto a la carpeta `cwd`: resuelve `.` y `..`,
// acepta `/` y `\`, rutas con unidad, UNC y relativas a la raíz de la unidad.
// Devuelve null si es relativa y no hay carpeta actual.
export function resolvePath(cwd: string | null, arg: string): string | null {
  const raw = unquote(arg).replace(/\//g, "\\");
  let prefix: string; // `C:\` o `\\servidor\recurso\`
  let rest: string;

  const drive = /^([A-Za-z]:)(\\?)(.*)$/.exec(raw);
  const unc = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/.exec(raw);
  if (unc) {
    prefix = `\\\\${unc[1]}\\${unc[2]}\\`;
    rest = unc[3] ?? "";
  } else if (drive && drive[2] === "\\") {
    prefix = `${drive[1]}\\`;
    rest = drive[3];
  } else {
    if (cwd === null) return null;
    const base = resolvePath(null, cwd.replace(/\//g, "\\").replace(/[\\]*$/, "\\"));
    if (base === null) return null;
    const bm = /^([A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\)(.*)$/.exec(base);
    if (!bm) return null;
    if (raw.startsWith("\\")) {
      // `\algo`: desde la raíz de la unidad actual.
      prefix = bm[1];
      rest = raw.slice(1);
    } else if (drive) {
      // `C:algo`: relativa a la carpeta actual de esa unidad; se toma la actual si coincide.
      prefix = bm[1];
      rest = (bm[1].toLowerCase() === `${drive[1].toLowerCase()}\\` ? `${bm[2]}\\` : "") + drive[3];
      if (bm[1].toLowerCase() !== `${drive[1].toLowerCase()}\\`) prefix = `${drive[1]}\\`;
    } else {
      prefix = bm[1];
      rest = `${bm[2]}\\${raw}`;
    }
  }

  const parts: string[] = [];
  for (const seg of rest.split("\\")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return prefix + parts.join("\\");
}

// Ruta de un enlace `file:///C:/…` de un programa, o null si no es de este equipo (los de red
// se dejan fuera: abrirlos saldría a la red). `#L12` es la línea.
export function fileUriPath(uri: string): { path: string; line: number | null } | null {
  try {
    const u = new URL(uri);
    if (u.protocol !== "file:" || (u.host !== "" && u.host !== "localhost")) return null;
    const path = decodeURIComponent(u.pathname);
    if (!/^\/[A-Za-z]:\//.test(path)) return null;
    const line = /^#L?(\d+)/.exec(u.hash);
    return { path: path.slice(1).replace(/\//g, "\\"), line: line ? Number(line[1]) : null };
  } catch {
    return null;
  }
}

// Clave para comparar rutas: Windows no distingue mayúsculas.
export const pathKey = (p: string): string => p.toLowerCase();

export const sameFile = (a: string, b: string): boolean => pathKey(a) === pathKey(b);

// Nombre del archivo (`PROGRESS.md`).
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("\\") + 1);
}

// Carpeta que lo contiene.
export function dirName(path: string): string {
  const i = path.lastIndexOf("\\");
  return i <= 2 && /^[A-Za-z]:/.test(path) ? path.slice(0, 3) : path.slice(0, i);
}

// Nombre de la carpeta del proyecto (la última), para el aviso al pasar el ratón.
export function projectName(path: string): string {
  return baseName(dirName(path)) || dirName(path);
}

// Tipo de archivo según su extensión: el Markdown se enseña renderizado; el resto, en RAW.
export function isMarkdown(path: string): boolean {
  return /\.(md|markdown|mdown)$/i.test(path);
}

// Lo que mandan las funciones `ver` y `fase` de la shell: `OSC 7777 ; comando ; carpeta ; argumentos`.
export interface OwnCommand {
  name: string;
  cwd: string | null;
  args: string;
}

export function parseOwnCommand(data: string): OwnCommand | null {
  const first = data.indexOf(";");
  if (first < 0) return null;
  const second = data.indexOf(";", first + 1);
  if (second < 0) return null;
  const name = data.slice(0, first);
  if (!/^[a-z]+$/.test(name)) return null;
  return { name, cwd: data.slice(first + 1, second) || null, args: data.slice(second + 1) };
}

export type FileKind = "markdown" | "text" | "image" | "pdf";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};

// Qué visor le toca al archivo según su extensión.
export function fileKind(path: string): FileKind {
  const ext = /\.([^.\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext in IMAGE_TYPES) return "image";
  return isMarkdown(path) ? "markdown" : "text";
}

// Tipo MIME para crear el `Blob` de una imagen o PDF.
export function mimeType(path: string): string {
  const ext = /\.([^.\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";
  return ext === "pdf" ? "application/pdf" : (IMAGE_TYPES[ext] ?? "application/octet-stream");
}

// Rutas listas para escribirlas en una terminal, separadas por espacios. Entre comillas si llevan
// algo que la shell no tomaría tal cual. PowerShell sustituye `$` y `` ` `` dentro de las dobles
// y toma las tipográficas por comillas: ahí van en simples.
export function quotePaths(paths: string[], powershell: boolean): string {
  return paths
    .map((p) => {
      if (/^[\p{L}\p{M}\p{N}\\/:._~-]+$/u.test(p)) return p;
      if (powershell && /[$`“”„]/.test(p)) return `'${p.replace(/['‘’‚‛]/g, "$&$&")}'`;
      return `"${p}"`;
    })
    .join(" ");
}
