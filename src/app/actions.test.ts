import { describe, expect, it, vi } from "vitest";
import { paletteItems } from "../palette/items";
import { TabsModel } from "../tabs/model";
import { buildActions, isPageReload, type ActionHost, type KeyLike } from "./actions";

const host = (o: Partial<ActionHost> = {}): ActionHost => ({
  newTab: vi.fn(),
  closeTab: vi.fn(),
  reopenTab: vi.fn(),
  canReopen: () => false,
  cycle: vi.fn(),
  goTo: vi.fn(),
  toggleGrid: vi.fn(),
  zoom: vi.fn(),
  toggleWrap: vi.fn(),
  canWrap: () => true,
  refresh: vi.fn(),
  canRefresh: () => true,
  editTab: vi.fn(),
  showChanges: vi.fn(),
  find: vi.fn(),
  canFind: () => true,
  openConfig: vi.fn(),
  installHook: vi.fn(),
  uninstallHook: vi.fn(),
  togglePalette: vi.fn(),
  ...o,
});

const key = (code: string, o: Partial<KeyLike> = {}): KeyLike => ({
  code,
  key: "",
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...o,
});

const actions = buildActions(host(), { shells: ["powershell", "cmd"] });
const hit = (e: KeyLike) => actions.filter((a) => a.matches?.(e)).map((a) => a.id);

describe("atajos del registro", () => {
  it("cada atajo lleva a una sola acción", () => {
    expect(hit(key("KeyT"))).toEqual(["new"]);
    expect(hit(key("KeyT", { shiftKey: true }))).toEqual(["reopen"]);
    expect(hit(key("KeyW"))).toEqual(["close"]);
    expect(hit(key("Tab"))).toEqual(["next"]);
    expect(hit(key("Tab", { shiftKey: true }))).toEqual(["prev"]);
    expect(hit(key("KeyG", { shiftKey: true }))).toEqual(["grid"]);
    expect(hit(key("KeyP", { shiftKey: true }))).toEqual(["palette"]);
    expect(hit(key("KeyF"))).toEqual(["find"]);
    expect(hit(key("Digit9"))).toEqual(["goto-9"]);
    expect(hit(key("Digit0", { key: "0" }))).toEqual(["zoom-reset"]);
    expect(hit(key("BracketRight", { key: "+" }))).toEqual(["zoom-1"]);
    expect(hit(key("KeyZ", { ctrlKey: false, altKey: true }))).toEqual(["wrap"]);
    expect(hit(key("KeyZ", { altKey: true }))).toEqual([]); // AltGr
  });
  it("`F5` solo vuelve a leer el archivo; ninguna tecla recarga la página", () => {
    const f5 = key("F5", { ctrlKey: false });
    expect(hit(f5)).toEqual(["refresh"]);
    const all = [f5, key("F5"), key("F5", { shiftKey: true }), key("KeyR"), key("KeyR", { shiftKey: true })];
    for (const e of all) expect(isPageReload(e)).toBe(true);
    for (const e of all.slice(1)) expect(hit(e)).toEqual([]);
    expect(isPageReload(key("", { key: "R", shiftKey: true }))).toBe(true); // tecla simulada
    expect(isPageReload(key("KeyR", { ctrlKey: false }))).toBe(false);
    expect(isPageReload(key("KeyR", { altKey: true }))).toBe(false); // AltGr
  });
  it("lo que es de la shell no se toca", () => {
    for (const code of ["KeyC", "KeyV", "KeyP", "KeyG", "KeyR", "KeyL"]) expect(hit(key(code))).toEqual([]);
    expect(hit(key("KeyW", { shiftKey: true }))).toEqual([]);
    expect(hit(key("KeyT", { altKey: true }))).toEqual([]); // AltGr es Ctrl+Alt
    expect(hit(key("KeyT", { ctrlKey: false }))).toEqual([]);
  });
});

describe("contenido de la paleta", () => {
  const model = new TabsModel();
  model.open({ id: 1, shell: "powershell", cwd: "C:\\proyectos\\juego" });
  model.open({ id: -1, shell: "powershell", cwd: "C:\\proyectos\\web", file: "C:\\proyectos\\web\\NOTAS.md" });

  it("acciones visibles y una entrada por pestaña", () => {
    const select = vi.fn();
    const items = paletteItems(actions, model, select);
    const labels = items.map((i) => i.label);
    expect(labels).toContain("Nueva pestaña: cmd");
    expect(labels).toContain("Instalar el hook de Claude Code");
    expect(labels).not.toContain("Paleta de comandos");
    expect(labels).not.toContain("Ir a la pestaña 1");
    expect(labels).not.toContain("Reabrir pestaña cerrada");
    expect(labels.slice(-2)).toEqual(["Pestaña 1: juego", "Pestaña 2: NOTAS.md"]);
    const tab = items[items.length - 1];
    expect(tab.shortcut).toBe("Ctrl+2");
    tab.run();
    expect(select).toHaveBeenCalledWith(-1);
  });
  it("lo que no se puede hacer no sale, y reabrir sale cuando hay qué", () => {
    const labels = paletteItems(
      buildActions(host({ canFind: () => false, canReopen: () => true }), { hookInstalled: true }),
      model,
      vi.fn(),
    ).map((i) => i.label);
    expect(labels).not.toContain("Buscar en la terminal");
    expect(labels).toContain("Reabrir pestaña cerrada");
    expect(labels).toContain("Reinstalar el hook de Claude Code");
  });
});
