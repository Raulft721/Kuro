import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";
import { snapshot } from "./snapshot";

const END = "\r\n\x1b[90m── hasta aquí";
async function after(data: string, cols = 20, max?: number): Promise<string | undefined> {
  const term = new Terminal({ cols, rows: 5, allowProposedApi: true, scrollback: 1000 });
  await new Promise<void>((r) => term.write(data, r));
  return snapshot(term, max)?.split(END)[0];
}

describe("snapshot", () => {
  it("copia el texto con sus colores y sin lo vacío del final", async () => {
    expect(await after("hola \x1b[31mrojo\x1b[0m fin\r\nñandú 漢字 x\r\n\r\n")).toBe(
      "hola \x1b[0;38;5;1mrojo\x1b[0m fin\r\nñandú 漢字 x",
    );
  });

  it("une las líneas partidas por el ancho", async () => {
    expect(await after("a".repeat(25) + "\r\nb")).toBe("a".repeat(25) + "\r\nb");
  });

  it("se queda con las últimas", async () => {
    const all = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\r\n");
    expect(await after(all, 20, 3)).toBe("l47\r\nl48\r\nl49");
  });

  it("incluye lo que enseñaba un programa a pantalla completa", async () => {
    expect(await after("antes\x1b[?1049h\x1b[Hdentro")).toBe("antes\r\ndentro");
  });

  it("sin nada escrito no guarda nada", async () => {
    expect(await after("\r\n\r\n")).toBeUndefined();
  });
});
