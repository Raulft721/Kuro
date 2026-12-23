import { describe, expect, it } from "vitest";
import { toggleTask } from "./tasks";

const apply = (text: string, line: number) => {
  const t = toggleTask(text, line);
  return t && text.slice(0, t.at) + t.mark + text.slice(t.at + 1);
};

describe("toggleTask", () => {
  it("marca y desmarca solo esa línea", () => {
    expect(apply("# a\n- [ ] uno\n- [x] dos [ ]\n", 1)).toBe("# a\n- [x] uno\n- [x] dos [ ]\n");
    expect(apply("# a\n- [ ] uno\n- [x] dos [ ]\n", 2)).toBe("# a\n- [ ] uno\n- [ ] dos [ ]\n");
  });
  it("listas numeradas, metidas y en citas", () => {
    expect(apply("1. [ ] a", 0)).toBe("1. [x] a");
    expect(apply("   * [X] a", 0)).toBe("   * [ ] a");
    expect(apply("> - [ ] a", 0)).toBe("> - [x] a");
  });
  it("sin casilla no hace nada", () => {
    expect(toggleTask("- uno [ ]", 0)).toBeNull();
    expect(toggleTask("x", 9)).toBeNull();
  });
});
