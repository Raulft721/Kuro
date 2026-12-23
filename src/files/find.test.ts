import { describe, expect, it } from "vitest";
import { findMatches, pickMatch } from "./find";

describe("buscar en archivos", () => {
  it("no distingue mayúsculas ni entiende expresiones regulares", () => {
    expect(findMatches("Ñu a.b ñU axb", "ñu").map((m) => m.start)).toEqual([0, 7]);
    expect(findMatches("a.b axb", "a.b")).toEqual([{ start: 0, end: 3 }]);
    expect(findMatches("(a) - [b]", "- [")).toEqual([{ start: 4, end: 7 }]);
    expect(findMatches("hola", "")).toEqual([]);
  });

  it("va a la siguiente o a la anterior dando la vuelta", () => {
    const m = findMatches("x_x_x", "x");
    expect(pickMatch(m, 0, false, true)?.start).toBe(0);
    expect(pickMatch(m, 0, false, false)?.start).toBe(2);
    expect(pickMatch(m, 4, false, false)?.start).toBe(0);
    expect(pickMatch(m, 0, true, false)?.start).toBe(4);
    expect(pickMatch([], 0, false, true)).toBeNull();
  });
});
