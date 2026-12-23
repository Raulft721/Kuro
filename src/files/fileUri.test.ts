import { describe, expect, it } from "vitest";
import { fileUriPath } from "./paths";

describe("fileUriPath", () => {
  it("saca la ruta y la línea", () => {
    expect(fileUriPath("file:///C:/mis%20cosas/a.md")).toEqual({ path: "C:\\mis cosas\\a.md", line: null });
    expect(fileUriPath("file:///C:/a.ts#L12")).toEqual({ path: "C:\\a.ts", line: 12 });
  });
  it("lo demás no vale: web, red o mal escrito", () => {
    for (const u of ["https://a.com/C:/x", "file://equipo/c/a.md", "file:////equipo/c/a.md", "file:///C:/%zz", "nada"]) {
      expect(fileUriPath(u)).toBeNull();
    }
  });
});
