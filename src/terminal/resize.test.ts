import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";
import { resizeLikeConpty } from "./resize";

const make = async (data: string, cols: number, rows: number) => {
  const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 100, windowsPty: { backend: "conpty" } });
  await new Promise<void>((r) => term.write(data, r));
  return term;
};
const settle = (term: Terminal) => new Promise<void>((r) => term.write("", r));
const screen = (term: Terminal) => {
  const b = term.buffer.active;
  return Array.from({ length: term.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? "");
};

describe("resizeLikeConpty", () => {
  it("al ensanchar no baja filas del historial y los marcadores siguen en su texto", async () => {
    // 6 filas en una pantalla de 5: "uno" está en el historial; la de 15 letras ocupa dos.
    const term = await make("uno\r\ndos\r\n" + "x".repeat(15) + "\r\ntres\r\nfin", 10, 5);
    expect(screen(term)[0]).toBe("dos");
    const mark = term.registerMarker(-1); // "tres"
    resizeLikeConpty(term, 20, 5);
    await settle(term);
    const b = term.buffer.active;
    expect(screen(term)).toEqual(["dos", "x".repeat(15), "tres", "fin", ""]);
    expect(b.getLine(mark.line)?.translateToString(true)).toBe("tres");
    expect(b.getLine(0)?.translateToString(true)).toBe("uno");
    expect([b.cursorX, b.cursorY]).toEqual([3, 3]);
  });

  it("si la primera línea viene partida del historial, deja sitio para su final", async () => {
    const term = await make("a\r\n" + "x".repeat(25) + "\r\ntres\r\nfin", 10, 4);
    expect(screen(term)).toEqual(["x".repeat(10), "x".repeat(5), "tres", "fin"]);
    resizeLikeConpty(term, 30, 4);
    await settle(term);
    expect(screen(term).slice(1, 3)).toEqual(["tres", "fin"]);
  });

  it("al ganar altura no baja filas del historial", async () => {
    const term = await make("1\r\n2\r\n3\r\n4\r\n5", 10, 3);
    resizeLikeConpty(term, 10, 5);
    await settle(term);
    expect(screen(term)).toEqual(["3", "4", "5", "", ""]);
  });

  it("sin historial, o al estrechar, es el cambio de tamaño normal", async () => {
    const term = await make("uno\r\ndos", 10, 5);
    resizeLikeConpty(term, 20, 5);
    resizeLikeConpty(term, 8, 5);
    await settle(term);
    expect(screen(term)).toEqual(["uno", "dos", "", "", ""]);
    expect(term.buffer.active.baseY).toBe(0);
  });
});
