import { describe, expect, it } from "vitest";
import {
  fileKind,
  mimeType,
  quotePaths,
  baseName,
  dirName,
  isMarkdown,
  parseOwnCommand,
  projectName,
  resolvePath,
  sameFile,
} from "./paths";

const cwd = String.raw`C:\Users\ana\juego`;

describe("resolvePath", () => {
  it("relativas a la carpeta actual", () => {
    expect(resolvePath(cwd, "PROGRESS.md")).toBe(String.raw`C:\Users\ana\juego\PROGRESS.md`);
    expect(resolvePath(cwd, "docs/plan/00-indice.md")).toBe(
      String.raw`C:\Users\ana\juego\docs\plan\00-indice.md`,
    );
    expect(resolvePath(cwd + "\\", ".\\a.md")).toBe(String.raw`C:\Users\ana\juego\a.md`);
  });
  it("con espacios y comillas", () => {
    expect(resolvePath(cwd, '"mis notas/hola mundo.md"')).toBe(
      String.raw`C:\Users\ana\juego\mis notas\hola mundo.md`,
    );
    expect(resolvePath(cwd, "'a b.md'")).toBe(String.raw`C:\Users\ana\juego\a b.md`);
  });
  it("con ..", () => {
    expect(resolvePath(cwd, "../otro/x.md")).toBe(String.raw`C:\Users\ana\otro\x.md`);
    expect(resolvePath(cwd, "../../../../../x.md")).toBe(String.raw`C:\x.md`);
  });
  it("absolutas, UNC y desde la raíz", () => {
    expect(resolvePath(cwd, String.raw`D:\a\..\b.md`)).toBe(String.raw`D:\b.md`);
    expect(resolvePath(null, "D:/a/b.md")).toBe(String.raw`D:\a\b.md`);
    expect(resolvePath(cwd, String.raw`\\srv\share\x\..\y.md`)).toBe(String.raw`\\srv\share\y.md`);
    expect(resolvePath(cwd, String.raw`\raiz.md`)).toBe(String.raw`C:\raiz.md`);
  });
  it("sin carpeta actual, una relativa no se puede resolver", () => {
    expect(resolvePath(null, "a.md")).toBeNull();
  });
  it("desde una unidad sola", () => {
    expect(resolvePath("C:", "a.md")).toBe(String.raw`C:\a.md`);
    expect(resolvePath("C:\\", "a.md")).toBe(String.raw`C:\a.md`);
  });
});

describe("nombres", () => {
  it("mayúsculas no cuentan", () => {
    expect(sameFile(String.raw`C:\A\b.md`, String.raw`c:\a\B.MD`)).toBe(true);
    expect(sameFile(String.raw`C:\A\b.md`, String.raw`C:\A\c.md`)).toBe(false);
  });
  it("nombre, carpeta y proyecto", () => {
    const p = String.raw`C:\Users\ana\juego\PROGRESS.md`;
    expect(baseName(p)).toBe("PROGRESS.md");
    expect(dirName(p)).toBe(String.raw`C:\Users\ana\juego`);
    expect(projectName(p)).toBe("juego");
    expect(dirName(String.raw`C:\a.md`)).toBe("C:\\");
  });
  it("Markdown por extensión", () => {
    expect(isMarkdown("a.md")).toBe(true);
    expect(isMarkdown("A.MD")).toBe(true);
    expect(isMarkdown("a.ts")).toBe(false);
  });
});

describe("parseOwnCommand", () => {
  it("separa comando, carpeta y argumentos (que pueden llevar ;)", () => {
    expect(parseOwnCommand(String.raw`ver;C:\x;a;b.md`)).toEqual({
      name: "ver",
      cwd: String.raw`C:\x`,
      args: "a;b.md",
    });
    expect(parseOwnCommand("ver;;")).toEqual({ name: "ver", cwd: null, args: "" });
  });
  it("rechaza lo mal formado", () => {
    expect(parseOwnCommand("ver")).toBeNull();
    expect(parseOwnCommand("VER;a;b")).toBeNull();
  });
});

describe("fileKind y mimeType", () => {
  it("distingue Markdown, texto, imágenes y PDF sin mirar mayúsculas", () => {
    expect(fileKind("C:\\a\\PROGRESS.md")).toBe("markdown");
    expect(fileKind("C:\\a\\main.ts")).toBe("text");
    expect(fileKind("C:\\a\\Makefile")).toBe("text");
    expect(fileKind("C:\\a\\Foto.PNG")).toBe("image");
    expect(fileKind("C:\\a\\x.svg")).toBe("image");
    expect(fileKind("C:\\a.b\\LEEME")).toBe("text");
    expect(fileKind("C:\\a\\Doc.Pdf")).toBe("pdf");
  });

  it("tipo MIME", () => {
    expect(mimeType("a.jpg")).toBe("image/jpeg");
    expect(mimeType("a.svg")).toBe("image/svg+xml");
    expect(mimeType("a.pdf")).toBe("application/pdf");
  });
});

describe("quotePaths", () => {
  it("solo pone comillas si hacen falta y separa con espacios", () => {
    expect(quotePaths(["C:\\a\\año_1.md", "C:\\mis cosas\\b.txt"], true)).toBe('C:\\a\\año_1.md "C:\\mis cosas\\b.txt"');
    expect(quotePaths(["C:\\a&b\\(1).txt"], false)).toBe('"C:\\a&b\\(1).txt"');
  });
  it("en PowerShell no deja que `$` se sustituya", () => {
    expect(quotePaths(["C:\\$x\\it's.txt"], true)).toBe("'C:\\$x\\it''s.txt'");
    expect(quotePaths(["C:\\$x\\it's.txt"], false)).toBe('"C:\\$x\\it\'s.txt"');
  });
});
