import { describe, expect, it } from "vitest";
import { gutterText, lineAtRow, rowStarts, surelyFits } from "./wrap";

describe("líneas partidas", () => {
  it("los números dejan huecos en las líneas que ocupan varias filas", () => {
    expect(gutterText([1, 3, 1])).toBe("1\n2\n\n\n3");
    expect(gutterText([1, 1])).toBe("1\n2");
    expect(gutterText([2, 1], 41)).toBe("42\n\n43");
  });

  it("fila en la que empieza cada línea, y al revés", () => {
    const starts = rowStarts([1, 3, 1]);
    expect(starts).toEqual([0, 1, 4, 5]);
    expect([0, 1, 2, 3, 4, 9].map((r) => lineAtRow(starts, r))).toEqual([0, 1, 1, 1, 2, 2]);
    expect(lineAtRow([0], 0)).toBe(0);
  });

  it("solo da por buenas sin medir las líneas ASCII cortas", () => {
    expect(surelyFits("hola", 4)).toBe(true);
    expect(surelyFits("hola!", 4)).toBe(false);
    expect(surelyFits("a\tb", 80)).toBe(false);
    expect(surelyFits("漢字", 80)).toBe(false);
  });
});
