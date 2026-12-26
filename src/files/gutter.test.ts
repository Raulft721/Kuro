import { describe, expect, it } from "vitest";
import { countLines, visibleLines } from "./gutter";
import { rowStarts } from "./wrap";

describe("columna de números", () => {
  it("cuenta líneas como al partir el texto", () => {
    for (const t of ["", "a", "a\n", "\n\n", "a\nb\nc"]) expect(countLines(t)).toBe(t.split("\n").length);
  });

  it("líneas a la vista con su margen, sin salirse del texto", () => {
    expect(visibleLines(10000, null, 5000, 40, 100)).toEqual([4900, 5141]);
    expect(visibleLines(10000, null, 0, 40, 100)).toEqual([0, 141]);
    expect(visibleLines(10000, null, 9990, 40, 100)).toEqual([9890, 10000]);
    expect(visibleLines(10, null, 9999, 40, 0)).toEqual([9, 10]); // el texto se acortó
  });

  it("con líneas partidas cuenta filas, no líneas", () => {
    // La línea 1 ocupa las filas 1 a 50.
    const starts = rowStarts([1, 50, 1, 1]);
    expect(visibleLines(4, starts, 10, 5, 0)).toEqual([1, 2]);
    expect(visibleLines(4, starts, 45, 6, 0)).toEqual([1, 3]);
  });
});
