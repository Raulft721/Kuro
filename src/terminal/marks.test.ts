import { describe, expect, it } from "vitest";
import { joinCommand, parseOsc133, parseOsc7 } from "./marks";

describe("parseOsc133", () => {
  it("lee las marcas y el código de salida", () => {
    expect(parseOsc133("A")).toEqual({ kind: "A" });
    expect(parseOsc133("B")).toEqual({ kind: "B" });
    expect(parseOsc133("C")).toEqual({ kind: "C" });
    expect(parseOsc133("D;0")).toEqual({ kind: "D", exitCode: 0 });
    expect(parseOsc133("D;-1073741510")).toEqual({ kind: "D", exitCode: -1073741510 });
  });

  it("D sin código (cmd o Enter vacío) da null", () => {
    expect(parseOsc133("D")).toEqual({ kind: "D", exitCode: null });
    expect(parseOsc133("D;x")).toEqual({ kind: "D", exitCode: null });
  });

  it("ignora lo desconocido", () => {
    expect(parseOsc133("Z")).toBeNull();
    expect(parseOsc133("")).toBeNull();
  });
});

describe("parseOsc7", () => {
  it("PowerShell: ruta codificada", () => {
    expect(parseOsc7("file://MI-PC/C%3A/Users/jos%C3%A9/mis%20cosas")).toBe(
      "C:\\Users\\josé\\mis cosas",
    );
    expect(parseOsc7("file://MI-PC/C%3A/")).toBe("C:\\");
  });

  it("cmd: ruta tal cual", () => {
    expect(parseOsc7("file://localhost/C:\\Users\\ana")).toBe("C:\\Users\\ana");
    expect(parseOsc7("file://localhost/D:\\")).toBe("D:\\");
    expect(parseOsc7("file://localhost/C:\\100% real")).toBe("C:\\100% real");
  });

  it("rechaza lo que no es file://", () => {
    expect(parseOsc7("http://x/y")).toBeNull();
  });
});

describe("joinCommand", () => {
  it("corta el prompt y junta las líneas partidas", () => {
    const lines = [
      { text: "PS C:\\> git log --one", wrapped: false },
      { text: "line -5", wrapped: true },
      { text: "salida", wrapped: false },
    ];
    expect(joinCommand(lines, 7)).toBe("git log --oneline -5");
  });

  it("vacío", () => {
    expect(joinCommand([], 0)).toBe("");
    expect(joinCommand([{ text: "PS C:\\> ", wrapped: false }], 7)).toBe("");
  });
});
