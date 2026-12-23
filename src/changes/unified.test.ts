import { describe, expect, it } from "vitest";
import { MAX_DIFF_LINES, parseUnified } from "./unified";

const HEAD = "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n";

describe("parseUnified", () => {
  it("numera las líneas viejas y nuevas y no confunde la cabecera", () => {
    expect(parseUnified(`${HEAD}@@ -3,3 +3,3 @@ fn a()\n igual\r\n--- vieja\n+++ nueva\n fin\n`)).toEqual([
      { kind: "hunk", text: "fn a()" },
      { kind: "same", text: "igual", oldLine: 3, newLine: 3 },
      { kind: "del", text: "-- vieja", oldLine: 4 },
      { kind: "add", text: "++ nueva", newLine: 4 },
      { kind: "same", text: "fin", oldLine: 5, newLine: 5 },
    ]);
  });

  it("binarios, renombrados y sin salto final", () => {
    expect(parseUnified("diff --git a/x b/x\nBinary files a/x and b/x differ\n")[0].kind).toBe("note");
    expect(parseUnified("rename from a.md\nrename to b.md\n")).toEqual([{ kind: "note", text: "Antes: a.md" }]);
    expect(parseUnified(`${HEAD}@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n`).map((l) => l.kind)).toEqual(["hunk", "del", "note", "add"]);
    expect(parseUnified("")).toEqual([]);
  });

  it("corta lo enorme", () => {
    const l = parseUnified(`${HEAD}@@ -0,0 +1,9000 @@\n${"+x\n".repeat(9000)}`);
    expect(l.length).toBe(MAX_DIFF_LINES + 1);
  });
});
