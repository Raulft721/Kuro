import { describe, expect, it } from "vitest";
import { isCopy, isFind, isPaste, pasteLines, pasteNeedsWarning, zoomAction } from "./keys";

const k = (o: Partial<Parameters<typeof zoomAction>[0]>) => ({
  code: "",
  key: "",
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...o,
});

describe("zoom", () => {
  it("acerca con = y +, aleja con -, restablece con 0", () => {
    expect(zoomAction(k({ key: "=", code: "Equal" }))).toBe(1);
    expect(zoomAction(k({ key: "+", code: "BracketRight" }))).toBe(1);
    expect(zoomAction(k({ key: "-", code: "Slash" }))).toBe(-1);
    expect(zoomAction(k({ key: "0", code: "Digit0" }))).toBe("reset");
    expect(zoomAction(k({ code: "NumpadAdd", key: "+" }))).toBe(1);
  });
  it("sin Ctrl no hace nada", () => {
    expect(zoomAction(k({ key: "-", ctrlKey: false }))).toBeNull();
  });
  it("Ctrl+1 sigue siendo de las pestañas", () => {
    expect(zoomAction(k({ key: "1", code: "Digit1" }))).toBeNull();
  });
});

describe("copiar, pegar y buscar", () => {
  it("Ctrl+C copia solo si hay selección", () => {
    expect(isCopy(k({ code: "KeyC" }), true)).toBe(true);
    expect(isCopy(k({ code: "KeyC" }), false)).toBe(false);
  });
  it("Ctrl+V pega, con o sin Shift", () => {
    expect(isPaste(k({ code: "KeyV" }))).toBe(true);
    expect(isPaste(k({ code: "KeyV", shiftKey: true }))).toBe(true);
    expect(isPaste(k({ code: "KeyV", ctrlKey: false }))).toBe(false);
  });
  it("Ctrl+F busca, pero no Ctrl+Shift+F", () => {
    expect(isFind(k({ code: "KeyF" }))).toBe(true);
    expect(isFind(k({ code: "KeyF", shiftKey: true }))).toBe(false);
  });
});

describe("aviso al pegar", () => {
  it("una línea no avisa, aunque acabe en salto", () => {
    expect(pasteNeedsWarning("ls")).toBe(false);
    expect(pasteNeedsWarning("ls\r\n")).toBe(false);
  });
  it("varias líneas avisan", () => {
    expect(pasteNeedsWarning("a\nb")).toBe(true);
    expect(pasteNeedsWarning("a\r\nb\r\n")).toBe(true);
    expect(pasteLines("a\r\nb\r\nc\r\n")).toBe(3);
  });
});
