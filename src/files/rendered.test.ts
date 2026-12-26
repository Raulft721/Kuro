import { describe, expect, it } from "vitest";
import { markdownChunks, renderMarkdown } from "./markdown";
import { marksBefore } from "./rendered";

const doc =
  "# Uno\n\nTexto con [ref] y [enlace](otro.md).\n\n- [ ] tarea\n- [x] hecha\n\n  dentro\n\n> cita\n> - lista\n\n" +
  "| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n\n1. uno\n2. dos\n\n***\n\nfin https://a.com\n\n[ref]: https://b.com\n";

describe("Markdown por trozos", () => {
  it("los trozos juntos dan lo mismo que de una vez", () => {
    for (const size of [1, 20, 60, 1000]) {
      const chunks = markdownChunks(doc);
      const parts: string[] = [];
      while (!chunks.done) parts.push(chunks.next(size));
      expect(parts.join("")).toBe(renderMarkdown(doc));
      if (size === 1) expect(parts.length).toBeGreaterThan(6);
    }
  });

  it("una referencia del final vale desde el primer trozo", () => {
    const chunks = markdownChunks(doc);
    chunks.next(1);
    expect(chunks.line).toBe(1);
    expect(chunks.next(1)).toContain('data-ext="https://b.com"');
    expect(chunks.line).toBe(3);
  });

  it("un texto vacío ya está acabado", () => {
    const chunks = markdownChunks("");
    expect(chunks.next(100)).toBe("");
    expect(chunks.done).toBe(true);
  });

  it("solo se marcan las líneas ya pintadas", () => {
    const m = marksBefore({ added: new Set([1, 9]), changed: new Set([5]), deleted: new Set([4, 5]) }, 5);
    expect([[...m.added], [...m.changed], [...m.deleted]]).toEqual([[1], [], [4]]);
  });
});
