// Enlaces de la terminal: subraya las URLs y las rutas que existen y las abre
// con `Ctrl+clic`. Si el programa usa el ratón, a las rutas les basta un clic.
// Solo trabaja en la línea que está bajo el ratón, cuando xterm la pide.
// La detección está en `links.ts`.
import { invoke } from "@tauri-apps/api/core";
import type { ILink, IMarker, Terminal } from "@xterm/xterm";
import { fileUriPath, resolvePath } from "../files/paths";
import { findLinks, type LinkMatch } from "./links";

// Lo que se recuerda de si una ruta existe: al mover el ratón se pregunta lo mismo muchas
// veces, pero un archivo recién creado tiene que salir enseguida.
const CACHE_MS = 3000;
const CACHE_MAX = 500;
// Tope de una línea partida en filas (una salida sin saltos no se recorre entera).
const MAX_ROWS = 20;

export interface LinkView {
  // La shell cambió de carpeta: las rutas de lo que salga a partir de aquí cuelgan de ella.
  onCwd(cwd: string): void;
  // Enlaces que manda el programa (OSC 8): `file:` va a una pestaña; lo demás, al navegador.
  openUri(uri: string): void;
  hoverUri(uri: string | null): void;
  dispose(): void;
}

export function attachLinks(
  term: Terminal,
  onPath: (path: string, line: number | null, column: number | null) => void,
): LinkView {
  const dirs: { marker: IMarker; cwd: string }[] = []; // carpeta por tramos de la salida
  let current: string | null = null;
  let oldest: string | null = null; // la del último tramo cuyo marcador ya se perdió
  const cache = new Map<string, { at: number; exists: boolean }>();

  const cwdAt = (row: number): string | null => {
    if (term.buffer.active.type === "alternate") return current;
    for (let i = dirs.length - 1; i >= 0; i--) {
      if (dirs[i].marker.line <= row) return dirs[i].cwd;
    }
    return oldest ?? current;
  };

  const exist = async (paths: string[]): Promise<Set<string>> => {
    const now = Date.now();
    const unknown = [...new Set(paths)].filter((p) => now - (cache.get(p)?.at ?? 0) > CACHE_MS);
    if (unknown.length > 0) {
      const found = await invoke<boolean[]>("files_exist", { paths: unknown });
      if (cache.size > CACHE_MAX) cache.clear();
      unknown.forEach((p, i) => cache.set(p, { at: now, exists: found[i] }));
    }
    return new Set(paths.filter((p) => cache.get(p)?.exists));
  };

  const openUrl = (url: string) => {
    void invoke("open_url", { url }).catch((e) => console.warn("[kuro] abrir URL", e));
  };

  const openUri = (uri: string) => {
    const file = fileUriPath(uri);
    file ? onPath(file.path, file.line, null) : openUrl(uri);
  };

  // El enlace que está bajo el ratón. Con un programa que usa el ratón, su clic es de Kuro: si le
  // llegase, el programa también lo abriría (Claude Code abre las URLs, y saldrían dos veces).
  // En una URL solo es de Kuro el `Ctrl+clic`; en una ruta, cualquiera.
  let hovered: { key: string; ctrlOnly: boolean; open: () => void } | null = null;
  let pressed: string | null = null;
  const onDown = (e: MouseEvent) => {
    pressed = null;
    if (e.button !== 0 || !hovered || term.modes.mouseTrackingMode === "none") return;
    if (hovered.ctrlOnly && !e.ctrlKey) return;
    pressed = hovered.key;
    e.preventDefault();
    e.stopPropagation();
  };
  const onUp = (e: MouseEvent) => {
    if (e.button !== 0 || pressed === null) return;
    const same = hovered?.key === pressed;
    pressed = null;
    e.preventDefault();
    e.stopPropagation();
    if (same) hovered!.open();
  };
  const root = term.element!;
  root.addEventListener("mousedown", onDown, true);
  window.addEventListener("mouseup", onUp, true);

  // La línea completa que pasa por la fila `row` y en qué celda está cada carácter.
  const logicalLine = (row: number) => {
    const buf = term.buffer.active;
    let first = row;
    while (first > 0 && row - first < MAX_ROWS && buf.getLine(first)?.isWrapped) first--;
    let text = "";
    const cells: { x: number; y: number; w: number }[] = [];
    for (let y = first; y < buf.length && y - first < MAX_ROWS; y++) {
      const line = buf.getLine(y);
      if (!line || (y > first && !line.isWrapped)) break;
      for (let x = 0; x < line.length; x++) {
        const cell = line.getCell(x);
        const w = cell?.getWidth() ?? 0;
        if (!cell || w === 0) continue; // segunda mitad de un carácter ancho
        const chars = cell.getChars() || " ";
        text += chars;
        for (let i = 0; i < chars.length; i++) cells.push({ x, y, w });
      }
    }
    return { text, cells };
  };

  const provider = term.registerLinkProvider({
    provideLinks(y, callback) {
      const { text, cells } = logicalLine(y - 1);
      const matches = findLinks(text).filter((m) => cells[m.start] && cells[m.end - 1]);
      if (matches.length === 0) return callback(undefined);
      const cwd = cwdAt(y - 1);
      const full = (m: LinkMatch) => (m.kind === "path" ? resolvePath(cwd, m.target) : null);
      const link = (m: LinkMatch, open: () => void, key: string): ILink => {
        const a = cells[m.start];
        const b = cells[m.end - 1];
        return {
          range: { start: { x: a.x + 1, y: a.y + 1 }, end: { x: b.x + b.w, y: b.y + 1 } },
          text: text.slice(m.start, m.end),
          activate: (e) => {
            if (e.ctrlKey) open();
          },
          hover: () => (hovered = { key, ctrlOnly: m.kind === "url", open }),
          leave: () => (hovered = null),
        };
      };
      exist(matches.map(full).filter((p): p is string => p !== null))
        .catch(() => new Set<string>())
        .then((found) => {
          const links: ILink[] = [];
          for (const m of matches) {
            const path = full(m);
            if (m.kind === "url") links.push(link(m, () => openUrl(m.target), m.target));
            else if (path && found.has(path)) links.push(link(m, () => onPath(path, m.line, m.column), `${path}:${m.line}:${m.column}`));
          }
          callback(links.length > 0 ? links : undefined);
        });
    },
  });

  // Un tramo nuevo desde la fila del cursor.
  const startDir = (cwd: string) => {
    const marker = term.registerMarker(0);
    if (!marker) return;
    const entry = { marker, cwd };
    dirs.push(entry);
    marker.onDispose(() => {
      const i = dirs.indexOf(entry);
      if (i >= 0) dirs.splice(i, 1);
      oldest = cwd;
    });
  };

  // Al limpiar la pantalla (`ESC[3J`) las filas se reutilizan: los tramos viejos no valen.
  const clearSub = term.parser.registerCsiHandler({ final: "J" }, (params) => {
    if (params[0] === 3 && term.buffer.active.type !== "alternate") {
      for (const d of [...dirs]) d.marker.dispose();
      oldest = current;
    }
    return false;
  });

  return {
    onCwd(cwd) {
      if (cwd === current) return;
      current = cwd;
      startDir(cwd);
    },
    openUri,
    hoverUri(uri) {
      hovered = uri === null ? null : { key: uri, ctrlOnly: !fileUriPath(uri), open: () => openUri(uri) };
    },
    dispose() {
      root.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mouseup", onUp, true);
      provider.dispose();
      clearSub.dispose();
    },
  };
}
