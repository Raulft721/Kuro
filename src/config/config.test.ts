import { describe, expect, it } from "vitest";
import { MAX_FONT, MIN_FONT, xtermTheme, zoomedSize } from "./config";

describe("zoomedSize", () => {
  it("sube y baja de uno en uno", () => {
    expect(zoomedSize(14, 1)).toBe(15);
    expect(zoomedSize(14, -1)).toBe(13);
  });
  it("respeta los límites", () => {
    expect(zoomedSize(MAX_FONT, 1)).toBe(MAX_FONT);
    expect(zoomedSize(MIN_FONT, -1)).toBe(MIN_FONT);
  });
  it("restablece al tamaño base", () => {
    expect(zoomedSize(30, "reset", 16)).toBe(16);
  });
});

describe("xtermTheme", () => {
  it("reparte los 16 colores ANSI en su sitio", () => {
    const ansi = Array.from({ length: 16 }, (_, i) => `#${i.toString(16).padStart(2, "0").repeat(3)}`);
    const t = xtermTheme({ background: "#000000", foreground: "#ffffff", cursor: "#00ff00", selection: "#00ff0044", ansi });
    expect(t.black).toBe(ansi[0]);
    expect(t.brightWhite).toBe(ansi[15]);
    expect(t.blue).toBe(ansi[4]);
    expect(t.brightBlue).toBe(ansi[12]);
    expect(t.cursorAccent).toBe("#000000");
  });
});
