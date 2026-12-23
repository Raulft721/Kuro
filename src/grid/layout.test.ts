import { describe, expect, it } from "vitest";
import { edges, evenSizes, gridShape, moveEdge, validSizes } from "./layout";

describe("gridShape", () => {
  it.each([
    [1, 1, 1],
    [2, 1, 2],
    [3, 2, 2],
    [4, 2, 2],
    [5, 2, 3],
    [6, 2, 3],
    [7, 3, 3],
    [8, 3, 3],
    [9, 3, 3],
    [10, 4, 3],
    [11, 4, 3],
    [12, 4, 3],
  ])("%i pestañas: %i filas × %i columnas", (count, rows, cols) => {
    expect(gridShape(count)).toEqual({ rows, cols, visibleRows: Math.min(rows, 3) });
  });
});

describe("tamaños de la cuadrícula", () => {
  it("mover un borde solo cambia sus dos vecinas y no las deja sin sitio", () => {
    const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]));
    near(moveEdge(evenSizes(2), 0, 0.7), [0.7, 0.3]);
    near(moveEdge([0.4, 0.4, 0.2], 1, 0.6), [0.4, 0.2, 0.4]);
    near(moveEdge(evenSizes(2), 0, 5), [0.88, 0.12]);
    near(moveEdge(evenSizes(2), 0, -1), [0.12, 0.88]);
    near(edges([0.7, 0.3]), [0, 0.7, 1]);
  });

  it("solo acepta tamaños guardados que cuadren", () => {
    expect(validSizes([0.7, 0.3], 2)).toBe(true);
    expect(validSizes([0.7, 0.3], 3)).toBe(false);
    expect(validSizes([0.7, 0.7], 2)).toBe(false);
    expect(validSizes(["1", 0], 2)).toBe(false);
    expect(validSizes(null, 1)).toBe(false);
  });
});
