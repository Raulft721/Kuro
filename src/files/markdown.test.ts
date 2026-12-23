import { describe, expect, it } from "vitest";
import { mdLinkTarget, renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("títulos, código y tablas", () => {
    const html = renderMarkdown("# Hola\n\n`x`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
    expect(html).toMatch(/<h1 data-l="0-1">Hola<\/h1>/);
    expect(html).toContain("<code>x</code>");
    expect(html).toContain("<table");
    expect(html).toContain("<td>2</td>");
  });

  it("casillas de solo lectura", () => {
    const html = renderMarkdown("- [x] hecho\n- [ ] falta\n- normal\n");
    expect(html).toMatch(/<ul class="task-list"/);
    expect(html).toMatch(/<li class="task-item"[^>]*><input type="checkbox" class="task" checked> hecho/);
    expect(html).toMatch(/<input type="checkbox" class="task"> falta/);
    expect(html).toMatch(/<li data-l="2-3">normal<\/li>/);
    expect(html).not.toContain("[x]");
  });

  it("no deja pasar HTML crudo", () => {
    const html = renderMarkdown("<script>alert(1)</script>\n\n<b>x</b>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("enlaces: a otro .md con data-ver, el resto con data-ext, y nunca navegan", () => {
    const html = renderMarkdown("[fase](docs/plan/07-ver.md#x) [web](https://a.com) [ancla](#abajo)");
    expect(html).toContain('data-ver="docs/plan/07-ver.md"');
    expect(html).toContain('data-ext="https://a.com"');
    expect(html).not.toContain('href="https');
    expect(html).not.toContain('href="docs');
  });
});

describe("líneas de origen", () => {
  it("cada bloque lleva sus líneas (desde 0, la última excluida)", () => {
    const html = renderMarkdown("# T\n\npárrafo\nsigue\n\n- a\n- b\n\n```js\nx\n```\n\n---\n");
    expect(html).toContain('<h1 data-l="0-1">');
    expect(html).toContain('<p data-l="2-4">');
    expect(html).toContain('<ul data-l="5-8">');
    expect(html).toContain('<li data-l="5-6">');
    expect(html).toMatch(/<li data-l="6-\d">b/);
    expect(html).toContain('<pre data-l="8-11"><code class="language-js">');
    expect(html).toContain('<hr data-l="12-13">');
  });

  it("también en bloques de código con sangría y en tablas", () => {
    const html = renderMarkdown("    codigo\n\n| a |\n|---|\n| 1 |\n");
    expect(html).toContain('<pre data-l="0-1">');
    expect(html).toContain('<table data-l="2-5">');
  });
});

describe("mdLinkTarget", () => {
  it("solo relativos a .md", () => {
    expect(mdLinkTarget("a/b.md")).toBe("a/b.md");
    expect(mdLinkTarget("a%20b.md#z")).toBe("a b.md");
    expect(mdLinkTarget("https://x.com/a.md")).toBeNull();
    expect(mdLinkTarget("mailto:a@b.c")).toBeNull();
    expect(mdLinkTarget("#x")).toBeNull();
    expect(mdLinkTarget("a.ts")).toBeNull();
  });
});
