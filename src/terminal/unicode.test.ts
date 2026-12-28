import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";
import { attachEmojiWidth } from "./unicode";

const make = (fixed = true) => {
  const term = new Terminal({ cols: 40, rows: 6, allowProposedApi: true, windowsPty: { backend: "conpty" } });
  if (fixed) attachEmojiWidth(term);
  return term;
};
const write = (term: Terminal, data: string) => new Promise<void>((r) => term.write(data, r));
const row = (term: Terminal, y: number) => term.buffer.active.getLine(y)?.translateToString(true);

describe("attachEmojiWidth", () => {
  it.each([
    ["✅", 2], ["⏳", 2], ["🔄", 2], ["🟢", 2], ["⬜", 2], ["⚠️", 2], ["👍🏽", 2], ["🇪🇸", 2], ["漢", 2],
    ["⚠", 1], ["●", 1], ["✻", 1], ["│", 1], ["█", 1], ["é", 1], ["e\u0301", 1], ["1", 1],
  ])("%s ocupa %i", async (text, width) => {
    const term = make();
    await write(term, text);
    expect(term.buffer.active.cursorX).toBe(width);
    expect(row(term, 0)).toBe(text);
  });

  // Como pinta Claude Code: baja de línea y vuelve atrás las columnas que cree haber escrito.
  it("las líneas con emoji no corren las siguientes", async () => {
    const lines = ["| ✅ |", "| ⏳ |", "| 🔄 |"].map((l) => `${l}\x1b[6D\x1b[B`).join("") + "fin";
    const term = make();
    await write(term, "\x1b[5G" + lines);
    expect(row(term, 3)).toBe("    fin");
    const old = make(false); // sin el arreglo se ve el fallo: una columna por emoji
    await write(old, "\x1b[5G" + lines);
    expect(row(old, 3)).toBe(" fin");
  });
});
