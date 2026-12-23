import { describe, expect, it } from "vitest";
import { findLinks } from "./links";

const paths = (s: string) =>
  findLinks(s)
    .filter((l) => l.kind === "path")
    .map((l) => [l.target, l.line, l.column]);
const urls = (s: string) => findLinks(s).filter((l) => l.kind === "url").map((l) => l.target);

describe("findLinks: rutas", () => {
  it("errores de Rust", () => {
    expect(paths("  --> src/main.rs:4:5")).toEqual([["src/main.rs", 4, 5]]);
    expect(paths("thread 'main' panicked at src\\lib.rs:10:9:")).toEqual([["src\\lib.rs", 10, 9]]);
  });
  it("errores de TypeScript", () => {
    expect(paths("src/a.ts(12,5): error TS2322: Type")).toEqual([["src/a.ts", 12, 5]]);
    expect(paths("src/a.ts:12:5 - error TS2322")).toEqual([["src/a.ts", 12, 5]]);
  });
  it("errores de C#", () => {
    expect(paths("C:\\repo\\Program.cs(7,13): error CS0103: x [C:\\repo\\app.csproj]")).toEqual([
      ["C:\\repo\\Program.cs", 7, 13],
      ["C:\\repo\\app.csproj", null, null],
    ]);
  });
  it("salida de Claude Code", () => {
    expect(paths("⏺ Update(src/terminal/links.ts)")).toEqual([["src/terminal/links.ts", null, null]]);
    expect(paths("Ver `docs/plan/00-indice.md:5`.")).toEqual([["docs/plan/00-indice.md", 5, null]]);
    expect(paths("│ Lee @src/main.ts, y PROGRESS.md.")).toEqual([
      ["src/main.ts", null, null],
      ["PROGRESS.md", null, null],
    ]);
  });
  it("entre comillas, con espacios", () => {
    expect(paths('abre "C:\\Mis cosas\\a b.txt":3 ya')).toEqual([["C:\\Mis cosas\\a b.txt", 3, null]]);
  });
  it("los apóstrofos de una frase no se tragan la ruta", () => {
    expect(paths("don't open src/a.ts:3, it's old")).toEqual([["src/a.ts", 3, null]]);
    expect(paths("el 'src/b.ts' y \"c.md\"")).toEqual([
      ["src/b.ts", null, null],
      ["c.md", null, null],
    ]);
    expect(paths("'.\\mis cosas\\a.txt'")).toEqual([[".\\mis cosas\\a.txt", null, null]]);
  });
  it("corchetes y puntuación", () => {
    expect(paths("app/[id]/page.tsx:2")).toEqual([["app/[id]/page.tsx", 2, null]]);
    expect(paths("(mira src/x.rs).")).toEqual([["src/x.rs", null, null]]);
  });
  it("las posiciones señalan el texto del enlace", () => {
    const s = "en `@src/a.ts:3` ya";
    const [l] = findLinks(s);
    expect(s.slice(l.start, l.end)).toBe("src/a.ts:3");
  });
  it("ni palabras sueltas, ni versiones, ni rutas de red", () => {
    expect(paths("hola mundo 1.2.3 y . .. /")).toEqual([]);
    expect(paths("\\\\equipo\\c$\\x.txt //equipo/x.txt")).toEqual([]);
  });
});

describe("findLinks: URLs", () => {
  it("localhost y puntuación final", () => {
    expect(urls("  ➜  Local:   http://localhost:5173/")).toEqual(["http://localhost:5173/"]);
    expect(urls("Ver (https://example.com/a?b=1&c=2).")).toEqual(["https://example.com/a?b=1&c=2"]);
    expect(urls("https://es.wikipedia.org/wiki/K_(letra)")).toEqual(["https://es.wikipedia.org/wiki/K_(letra)"]);
  });
  it("una URL no sale además como ruta", () => {
    expect(paths("http://localhost:5173/src/main.ts")).toEqual([]);
  });
  it("solo http y https", () => {
    expect(urls("ftp://x.com y http:// sola")).toEqual([]);
  });
});
