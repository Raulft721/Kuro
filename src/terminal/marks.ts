// Lectura de las marcas de la integración de shell (OSC 133 y OSC 7).
// Funciones puras para poder probarlas sin xterm.

export type Mark =
  | { kind: "A" } // empieza el prompt
  | { kind: "B" } // empieza lo que escribe el usuario
  | { kind: "C" } // se ejecuta el comando (cmd no lo manda)
  | { kind: "D"; exitCode: number | null }; // terminó; null si no se sabe

// Contenido de un OSC 133 (lo que va tras "133;").
export function parseOsc133(data: string): Mark | null {
  const [kind, code] = data.split(";");
  switch (kind) {
    case "A":
    case "B":
    case "C":
      return { kind };
    case "D": {
      const n = code === undefined || code === "" ? NaN : Number(code);
      return { kind: "D", exitCode: Number.isInteger(n) ? n : null };
    }
    default:
      return null;
  }
}

// Contenido de un OSC 7 (`file://equipo/C%3A/ruta`) a ruta de Windows.
// cmd manda la ruta tal cual, con barras invertidas y sin codificar.
export function parseOsc7(data: string): string | null {
  const m = /^file:\/\/[^/]*\/(.*)$/.exec(data);
  if (!m) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[1]);
  } catch {
    path = m[1];
  }
  path = path.replace(/\//g, "\\");
  // `C:` sola es "la carpeta actual de C:"; la raíz es `C:\`.
  if (/^[A-Za-z]:$/.test(path)) path += "\\";
  return path || null;
}

// Texto del comando: desde la columna `col` de la primera línea, más las líneas
// siguientes que son continuación (la línea larga se partió al llegar al borde).
export function joinCommand(lines: { text: string; wrapped: boolean }[], col: number): string {
  if (lines.length === 0) return "";
  let out = lines[0].text.slice(col);
  for (const line of lines.slice(1)) {
    if (!line.wrapped) break;
    out += line.text;
  }
  return out.trim();
}
