import { describe, expect, it } from "vitest";
import { createPromptSync, SYNC_KEY } from "./promptSync";

describe("createPromptSync", () => {
  it("tras un cambio de tamaño avisa una sola vez, delante de lo tecleado", () => {
    const sync = createPromptSync(true);
    sync.onMark({ kind: "B" });
    expect(sync.input("a")).toBe("a");
    sync.onResize();
    sync.onResize();
    expect(sync.input("b")).toBe(SYNC_KEY + "b");
    expect(sync.input("c")).toBe("c");
  });
  it("con un programa en marcha no le manda nada; al volver al prompt, sí", () => {
    const sync = createPromptSync(true);
    sync.onResize();
    expect(sync.input("a")).toBe("a"); // aún no hay prompt
    sync.onMark({ kind: "B" });
    sync.onMark({ kind: "C" });
    expect(sync.input("b")).toBe("b");
    sync.onMark({ kind: "D", exitCode: 0 });
    sync.onMark({ kind: "A" });
    sync.onMark({ kind: "B" });
    expect(sync.input("c")).toBe(SYNC_KEY + "c");
  });
  it("en cmd no hace nada", () => {
    const sync = createPromptSync(false);
    sync.onMark({ kind: "B" });
    sync.onResize();
    expect(sync.input("a")).toBe("a");
  });
});
