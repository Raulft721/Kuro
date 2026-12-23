import { describe, expect, it } from "vitest";
import {
  classifyInput,
  historyMatches,
  lastWord,
  parseHistory,
  suggest,
  type SuggestContext,
  type SuggestFs,
} from "./suggest";

// Disco de mentira: carpetas (acaban en `\`) y archivos.
function fakeFs(paths: string[]): SuggestFs {
  const all = paths.map((p) => ({ path: p.replace(/\\$/, ""), isDir: p.endsWith("\\") }));
  const split = (p: string) => {
    const i = p.lastIndexOf("\\");
    return { dir: p.slice(0, i), name: p.slice(i + 1) };
  };
  return {
    async complete(dir, prefix, dirsOnly) {
      const hit = all
        .filter((e) => split(e.path).dir.toLowerCase() === dir.replace(/\\$/, "").toLowerCase())
        .filter((e) => split(e.path).name.toLowerCase().startsWith(prefix.toLowerCase()) && (e.isDir || !dirsOnly))
        .map((e) => ({ name: split(e.path).name, isDir: e.isDir }))
        .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))[0];
      return hit ?? null;
    },
    async kind(path) {
      const hit = all.find((e) => e.path.toLowerCase() === path.toLowerCase());
      return hit ? (hit.isDir ? "dir" : "file") : "none";
    },
  };
}

const DOCS = "C:\\Users\\ana\\Documents";
const fs = fakeFs([
  `${DOCS}\\Proyectos_web\\`,
  `${DOCS}\\Proyectos_web\\terminal\\`,
  `${DOCS}\\Mis cosas\\`,
  `${DOCS}\\Mis cosas\\notas de hoy.md`,
  `${DOCS}\\Pruebas.txt`,
  `${DOCS}\\it's\\`,
  `${DOCS}\\Tom\u2019s;x\\`,
  "C:\\server\\",
]);
const ctx = (history: string[] = [], shell: SuggestContext["shell"] = "powershell"): SuggestContext => ({
  shell,
  cwd: DOCS,
  history,
});
const ghost = async (line: string, c = ctx()) => (await suggest(line, c, fs))?.ghost ?? null;

describe("historial", () => {
  it("lee el archivo y se salta los comandos de varias líneas", () => {
    const a = parseHistory("uno  \r\ndos `\r\n  sigue\r\ntres\r\n\r\ncon\ttab\r\nfoo `\r\n");
    expect(a.entries).toEqual(["uno", "tres"]);
    expect(a.continued).toBe(true);
    expect(parseHistory("resto\nnuevo\n", a.continued).entries).toEqual(["nuevo"]);
  });

  it("gana el más reciente, sin distinguir mayúsculas y sin repetir", async () => {
    const h = ["git status", "Git Stash", "git status", "git log"];
    expect(historyMatches(h, "git st", 5)).toEqual(["git status", "Git Stash"]);
    expect(await ghost("GIT S", ctx(h))).toBe("tatus");
  });

  it("no sugiere lo que ya está entero ni con la línea vacía", async () => {
    expect(await ghost("git log", ctx(["git log"]))).toBe(null);
    expect(await ghost("", ctx(["dir"]))).toBe(null);
    expect(await ghost("   ", ctx(["    x"]))).toBe(null);
  });

  it("va antes que las rutas", async () => {
    expect(await ghost("cd Pro", ctx(["cd Proyectos_web\\terminal"]))).toBe("yectos_web\\terminal");
  });

  it("un `cd` a una carpeta que desde aquí no existe no vale", async () => {
    const h = ["cd Proyectos_web", "cd Proyectos_de_otro_sitio"];
    expect(await ghost("cd Pro", ctx(h))).toBe("yectos_web");
    expect(await ghost("cd Pro", ctx(["cd Proyectos_de_otro_sitio"]))).toBe("yectos_web\\");
    expect(await ghost("cd $env:T", ctx(["cd $env:TEMP"]))).toBe("EMP");
  });

  it("en cmd no hay historial", async () => {
    expect(await ghost("git s", ctx(["git status"], "cmd"))).toBe(null);
  });
});

describe("rutas", () => {
  it("`cd` sugiere solo carpetas", async () => {
    expect(await suggest("cd Pro", ctx(), fs)).toEqual({ ghost: "yectos_web\\", erase: 0, insert: "yectos_web\\" });
    expect(await ghost("cd Pru")).toBe(null);
    expect(await ghost("ver Pru")).toBe("ebas.txt");
    expect(await ghost("cd proyectos_web\\ter")).toBe("minal\\");
    expect(await ghost("cd .\\Proyectos_web/ter")).toBe("minal\\");
    expect(await ghost("cd Proyectos_web\\ter", ctx([], "cmd"))).toBe("minal\\");
  });

  it("no sugiere sin nombre a medias, ni en el nombre del comando, ni en opciones", async () => {
    for (const line of ["cd ", "cd Proyectos_web\\", "Pro", "ls -Pro", "cd $Pro", "echo a; Pro"]) {
      expect(await ghost(line)).toBe(null);
    }
  });

  it("con espacios reescribe la palabra entre comillas", async () => {
    expect(await suggest("cd Mis", ctx(), fs)).toEqual({ ghost: " cosas\\", erase: 3, insert: "'Mis cosas\\'" });
    expect(await suggest("cd Mis", ctx([], "cmd"), fs)).toEqual({ ghost: " cosas\\", erase: 3, insert: '"Mis cosas\\"' });
    expect((await suggest("cd it", ctx(), fs))?.insert).toBe("'it''s\\'");
  });

  it("las comillas tipográficas también se escapan en PowerShell", async () => {
    expect((await suggest("cd To", ctx(), fs))?.insert).toBe("'Tom\u2019\u2019s;x\\'");
    expect((await suggest("cd 'To", ctx(), fs))?.insert).toBe("'Tom\u2019\u2019s;x\\'");
  });

  it("una ruta de red a medias no se busca en la unidad actual", async () => {
    expect(await ghost("cd \\\\serv")).toBe(null);
    expect(await ghost("cd \\serv")).toBe("er\\");
  });

  it("dentro de comillas abiertas añade y cierra", async () => {
    expect(await suggest('cd "Mis co', ctx(), fs)).toEqual({ ghost: 'sas\\"', erase: 0, insert: 'sas\\"' });
    expect((await suggest("ver 'Mis cosas\\no", ctx(), fs))?.insert).toBe("tas de hoy.md'");
    // Tras cerrar las comillas y seguir, se reescribe entera.
    expect(await suggest("ver 'Mis cosas\\'no", ctx(), fs)).toEqual({
      ghost: "tas de hoy.md",
      erase: "'Mis cosas\\'no".length,
      insert: "'Mis cosas\\notas de hoy.md'",
    });
  });

  it("separa bien las palabras", () => {
    expect(lastWord('git add "a b', "powershell")).toMatchObject({ command: "git", words: 3, value: "a b", quote: '"' });
    expect(lastWord("x | cd 'it''s", "powershell")).toMatchObject({ command: "cd", words: 2, value: "it's" });
    expect(lastWord("cd ", "powershell")).toBe(null);
  });
});

describe("entrada", () => {
  it("distingue escribir de moverse", () => {
    for (const d of ["a", "hola mundo", "ñ", "\x7f", "\x7f\x7fab", "\b"]) expect(classifyInput(d)).toBe("type");
    for (const d of ["\t", "\x1b[A", "\x1b[C", "\x1b", "\x03", "\x12", "\x1b[Z"]) expect(classifyInput(d)).toBe("mute");
    expect(classifyInput("\r")).toBe("enter");
    expect(classifyInput("a\rb")).toBe("enter");
    for (const d of ["\x1b[12;40R", "\x1b[I", "\x1b[O", "\x1b[?1;2c"]) expect(classifyInput(d)).toBe("ignore");
  });
});
