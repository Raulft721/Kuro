import { describe, expect, it } from "vitest";
import { diffLines, diffText } from "./diff";

const L = (s: string) => s.split("");
const arr = (s: Set<number>) => [...s].sort((a, b) => a - b);

describe("diffLines", () => {
  it("sin cambios no marca nada", () => {
    const m = diffLines(L("abc"), L("abc"));
    expect([m.added.size, m.changed.size, m.deleted.size]).toEqual([0, 0, 0]);
  });

  it("añadir al principio, en medio y al final", () => {
    expect(arr(diffLines(L("abc"), L("Xabc")).added)).toEqual([0]);
    expect(arr(diffLines(L("abc"), L("abXc")).added)).toEqual([2]);
    expect(arr(diffLines(L("abc"), L("abcX")).added)).toEqual([3]);
    expect(arr(diffLines(L("abc"), L("abcXY")).added)).toEqual([3, 4]);
  });

  it("cambiar al principio, en medio y al final", () => {
    expect(arr(diffLines(L("abc"), L("Xbc")).changed)).toEqual([0]);
    expect(arr(diffLines(L("abc"), L("aXc")).changed)).toEqual([1]);
    expect(arr(diffLines(L("abc"), L("abX")).changed)).toEqual([2]);
    const m = diffLines(L("abc"), L("aXc"));
    expect(m.added.size + m.deleted.size).toBe(0);
  });

  it("borrar al principio, en medio y al final deja una marca", () => {
    expect(arr(diffLines(L("abc"), L("bc")).deleted)).toEqual([0]);
    expect(arr(diffLines(L("abc"), L("ac")).deleted)).toEqual([1]);
    expect(arr(diffLines(L("abc"), L("ab")).deleted)).toEqual([2]);
    const m = diffLines(L("abc"), L("ab"));
    expect(m.added.size + m.changed.size).toBe(0);
  });

  it("cambiar una línea y añadir otras: cambiada la primera y nuevas las demás", () => {
    const m = diffLines(L("abc"), L("aXYZc"));
    expect(arr(m.changed)).toEqual([1]);
    expect(arr(m.added)).toEqual([2, 3]);
  });

  it("cambiar dos líneas y borrar una: la marca va tras las cambiadas", () => {
    const m = diffLines(L("abcde"), L("aXe"));
    expect(arr(m.changed)).toEqual([1]);
    expect(arr(m.deleted)).toEqual([2]);
  });

  it("varios trozos a la vez", () => {
    const m = diffLines(L("abcdefg"), L("aXcdfgH"));
    expect(arr(m.changed)).toEqual([1]);
    expect(arr(m.deleted)).toEqual([4]);
    expect(arr(m.added)).toEqual([6]);
  });

  it("todo nuevo o todo borrado", () => {
    expect(arr(diffLines([], L("ab")).added)).toEqual([0, 1]);
    expect(arr(diffLines(L("ab"), []).deleted)).toEqual([0]);
  });

  it("con muchísimas diferencias no se cuelga y marca el trozo", () => {
    const a = Array.from({ length: 4000 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 4000 }, (_, i) => `b${i}`);
    const m = diffLines(a, b);
    expect(m.changed.size).toBe(4000);
  });

  it("un archivo grande con un cambio suelto es rápido", () => {
    const a = Array.from({ length: 100000 }, (_, i) => `línea ${i}`);
    const b = a.slice();
    b[50000] = "otra";
    const t0 = performance.now();
    const m = diffLines(a, b);
    expect(arr(m.changed)).toEqual([50000]);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe("diffText", () => {
  it("trabaja con líneas de un texto", () => {
    const m = diffText("uno\ndos\ntres", "uno\nDOS\ntres\ncuatro");
    expect(arr(m.changed)).toEqual([1]);
    expect(arr(m.added)).toEqual([3]);
  });
});
