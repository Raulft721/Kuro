import { describe, expect, it } from "vitest";
import { blockForDeletion, innermost, type Block } from "./bars";

const b = (start: number, end: number, kids: Block[] = []): Block => ({ start, end, kids });

describe("bloques de origen", () => {
  // # T (0) · párrafo (2-4) · lista 5-8 con dos elementos
  const li1 = b(5, 6);
  const li2 = b(6, 8);
  const tree = [b(0, 1), b(2, 4), b(5, 8, [li1, li2])];

  it("la línea va al bloque más interno", () => {
    expect(innermost(tree, 0)).toBe(tree[0]);
    expect(innermost(tree, 3)).toBe(tree[1]);
    expect(innermost(tree, 5)).toBe(li1);
    expect(innermost(tree, 7)).toBe(li2);
  });

  it("una línea entre bloques (en blanco) no es de ninguno", () => {
    expect(innermost(tree, 1)).toBeNull();
    expect(innermost(tree, 4)).toBeNull();
    expect(innermost(tree, 99)).toBeNull();
  });

  it("el borrado va al bloque que tiene esa línea o al siguiente", () => {
    expect(blockForDeletion(tree, 0)).toBe(tree[0]);
    expect(blockForDeletion(tree, 1)).toBe(tree[1]); // línea en blanco: el de después
    expect(blockForDeletion(tree, 6)).toBe(li2);
    expect(blockForDeletion(tree, 5)).toBe(li1);
    expect(blockForDeletion(tree, 8)).toBeNull(); // al final: no hay siguiente
  });
});
