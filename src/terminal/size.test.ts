import { describe, expect, it } from "vitest";
import { needsResize } from "./size";

describe("needsResize", () => {
  it("avisa la primera vez", () => {
    expect(needsResize(null, { cols: 80, rows: 24 })).toBe(true);
  });

  it("no avisa si el tamaño no cambia", () => {
    expect(needsResize({ cols: 80, rows: 24 }, { cols: 80, rows: 24 })).toBe(false);
  });

  it("avisa si cambian columnas o filas", () => {
    expect(needsResize({ cols: 80, rows: 24 }, { cols: 100, rows: 24 })).toBe(true);
    expect(needsResize({ cols: 80, rows: 24 }, { cols: 80, rows: 30 })).toBe(true);
  });

  it("ignora tamaños imposibles (ventana minimizada)", () => {
    expect(needsResize(null, { cols: 0, rows: 0 })).toBe(false);
    expect(needsResize({ cols: 80, rows: 24 }, { cols: 1, rows: 24 })).toBe(false);
    expect(needsResize(null, { cols: NaN, rows: 24 })).toBe(false);
  });
});
