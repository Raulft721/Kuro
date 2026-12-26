import { describe, expect, it } from "vitest";
import { keepIfEqual } from "./rowReuse";

// Fila y celdas de mentira (sin DOM): lo justo que usa `keepIfEqual`.
const cell = (text: string) => ({ text, isEqualNode: (o: { text: string }) => o.text === text });
function makeRow() {
  const row = {
    childNodes: [] as unknown[],
    writes: 0,
    replaceChildren(...next: unknown[]) {
      this.childNodes = next;
      this.writes++;
    },
  };
  keepIfEqual(row as unknown as Element);
  return row;
}

describe("keepIfEqual", () => {
  it("no toca la fila si queda igual", () => {
    const row = makeRow();
    row.replaceChildren(cell("a"), cell("b"));
    row.replaceChildren(cell("a"), cell("b"));
    expect(row.writes).toBe(1);
  });

  it("la cambia si varía el texto o el número de trozos", () => {
    const row = makeRow();
    row.replaceChildren(cell("a"), cell("b"));
    row.replaceChildren(cell("a"), cell("c"));
    row.replaceChildren(cell("a"));
    row.replaceChildren();
    expect(row.writes).toBe(4);
    expect(row.childNodes).toEqual([]);
  });
});
