import { describe, expect, it } from "vitest";
import { TabsModel, tabTitle, type Tab } from "./model";

const tab = (id: number, cwd: string | null = null): Tab => ({ id, shell: "powershell", cwd });

function modelWith(...ids: number[]): TabsModel {
  const m = new TabsModel();
  ids.forEach((id) => m.open(tab(id)));
  return m;
}
const ids = (m: TabsModel) => m.tabs.map((t) => t.id);

describe("abrir y numerar", () => {
  it("la nueva va al final y queda activa", () => {
    const m = modelWith(10, 11, 12);
    expect(ids(m)).toEqual([10, 11, 12]);
    expect(m.activeId).toBe(12);
    expect([10, 11, 12].map((id) => m.numberOf(id))).toEqual([1, 2, 3]);
    expect(m.numberOf(99)).toBe(0);
  });
});

describe("cerrar", () => {
  it("cerrar la activa pasa a la de su derecha", () => {
    const m = modelWith(1, 2, 3);
    m.activate(2);
    expect(m.close(2)?.id).toBe(3);
    expect(ids(m)).toEqual([1, 3]);
  });

  it("cerrar la última activa pasa a la de su izquierda", () => {
    const m = modelWith(1, 2, 3);
    expect(m.close(3)?.id).toBe(2);
  });

  it("cerrar otra no cambia la activa y los números se recalculan", () => {
    const m = modelWith(1, 2, 3);
    m.close(1);
    expect(m.activeId).toBe(3);
    expect(m.numberOf(2)).toBe(1);
    expect(m.numberOf(3)).toBe(2);
  });

  it("cerrar la única deja la lista vacía", () => {
    const m = modelWith(1);
    expect(m.close(1)).toBeNull();
    expect(m.tabs).toEqual([]);
    expect(m.activeId).toBeNull();
  });

  it("cerrar un id que no existe no hace nada", () => {
    const m = modelWith(1, 2);
    m.close(99);
    expect(ids(m)).toEqual([1, 2]);
    expect(m.hasClosed).toBe(false);
  });
});

describe("reabrir la última cerrada", () => {
  it("devuelve shell y carpeta, de la más reciente a la más antigua", () => {
    const m = new TabsModel();
    m.open({ id: 1, shell: "cmd", cwd: "C:\\uno" });
    m.open({ id: 2, shell: "pwsh", cwd: "C:\\dos" });
    m.close(1);
    m.close(2);
    expect(m.takeClosed()).toEqual({ shell: "pwsh", cwd: "C:\\dos", index: 0 });
    expect(m.takeClosed()).toEqual({ shell: "cmd", cwd: "C:\\uno", index: 0 });
    expect(m.takeClosed()).toBeNull();
  });

  it("recuerda la carpeta más reciente", () => {
    const m = modelWith(1);
    m.setCwd(1, "C:\\nueva");
    m.close(1);
    expect(m.takeClosed()?.cwd).toBe("C:\\nueva");
  });

  it("solo guarda las últimas 20", () => {
    const m = new TabsModel();
    for (let i = 1; i <= 25; i++) m.open(tab(i, `C:\\${i}`));
    for (let i = 1; i <= 25; i++) m.close(i);
    let n = 0;
    while (m.takeClosed()) n++;
    expect(n).toBe(20);
  });
});

describe("mover", () => {
  it("arrastrar la 5 a la 1 recalcula los números", () => {
    const m = modelWith(1, 2, 3, 4, 5);
    m.move(5, 0);
    expect(ids(m)).toEqual([5, 1, 2, 3, 4]);
    expect(m.numberOf(5)).toBe(1);
    expect(m.numberOf(4)).toBe(5);
  });

  it("mover a la derecha y límites", () => {
    const m = modelWith(1, 2, 3);
    m.move(1, 2);
    expect(ids(m)).toEqual([2, 3, 1]);
    m.move(1, 99);
    expect(ids(m)).toEqual([2, 3, 1]);
    m.move(3, -4);
    expect(ids(m)).toEqual([3, 2, 1]);
  });

  it("no cambia la pestaña activa", () => {
    const m = modelWith(1, 2, 3);
    m.activate(2);
    m.move(3, 0);
    expect(m.activeId).toBe(2);
  });
});

describe("intercambiar", () => {
  it("cambia solo esas dos, en los dos sentidos, y sus números", () => {
    const m = modelWith(1, 2, 3, 4);
    m.activate(3);
    m.swap(1, 4);
    expect(ids(m)).toEqual([4, 2, 3, 1]);
    expect(m.numberOf(1)).toBe(4);
    expect(m.goTo(1)?.id).toBe(4);
    m.activate(3);
    m.swap(1, 2);
    expect(ids(m)).toEqual([4, 1, 3, 2]);
    expect(m.activeId).toBe(3);
  });

  it("con una pestaña que no existe no hace nada", () => {
    const m = modelWith(1, 2);
    m.swap(1, 99);
    expect(ids(m)).toEqual([1, 2]);
  });
});

describe("saltar entre pestañas", () => {
  it("Ctrl+Tab y Ctrl+Shift+Tab dan la vuelta", () => {
    const m = modelWith(1, 2, 3);
    expect(m.cycle(1)?.id).toBe(1);
    expect(m.cycle(-1)?.id).toBe(3);
    expect(m.cycle(-1)?.id).toBe(2);
  });

  it("Ctrl+1…8 va a esa pestaña y Ctrl+9 a la última", () => {
    const m = modelWith(1, 2, 3);
    expect(m.goTo(2)?.id).toBe(2);
    expect(m.goTo(1)?.id).toBe(1);
    expect(m.goTo(9)?.id).toBe(3);
  });

  it("un número sin pestaña no hace nada", () => {
    const m = modelWith(1, 2);
    m.activate(1);
    expect(m.goTo(5)?.id).toBe(1);
    expect(m.activeId).toBe(1);
  });

  it("con más de 9 pestañas, Ctrl+9 sigue yendo a la última", () => {
    const m = new TabsModel();
    for (let i = 1; i <= 12; i++) m.open(tab(i));
    expect(m.goTo(9)?.id).toBe(12);
    expect(m.goTo(8)?.id).toBe(8);
  });
});

describe("título", () => {
  it("usa la carpeta actual", () => {
    expect(tabTitle(tab(1, "C:\\Users\\ana\\proyecto"))).toBe("proyecto");
    expect(tabTitle(tab(1, "C:\\Users\\ana\\proyecto\\"))).toBe("proyecto");
  });
  it("con Claude abierto pone Claude Code, salvo que el usuario le diera nombre", () => {
    const t: Tab = { ...tab(1, "C:\\proyecto"), claude: true };
    expect(tabTitle(t)).toBe("Claude Code");
    expect(tabTitle({ ...t, name: "api" })).toBe("api");
    expect(tabTitle({ ...t, claude: false })).toBe("proyecto");
  });
  it("una unidad se ve como C:\\", () => {
    expect(tabTitle(tab(1, "C:\\"))).toBe("C:\\");
  });
  it("sin carpeta usa el nombre de la shell", () => {
    expect(tabTitle(tab(1))).toBe("PowerShell");
    expect(tabTitle({ id: 1, shell: "cmd", cwd: null })).toBe("cmd");
    expect(tabTitle({ id: 1, shell: "pwsh", cwd: null })).toBe("PowerShell 7");
  });
});

describe("pestañas de archivo", () => {
  const file = (id: number, path: string): Tab => ({
    id,
    shell: "powershell",
    cwd: path.slice(0, path.lastIndexOf("\\")),
    file: path,
  });

  it("el título es el nombre del archivo", () => {
    expect(tabTitle(file(-1, "C:\\juego\\docs\\PROGRESS.md"))).toBe("PROGRESS.md");
  });

  it("findFile compara la ruta completa sin mirar mayúsculas", () => {
    const m = new TabsModel();
    m.open(tab(1));
    m.open(file(-1, "C:\\juego\\PROGRESS.md"));
    m.open(file(-2, "C:\\otro\\PROGRESS.md"));
    expect(m.findFile("c:\\JUEGO\\progress.md")?.id).toBe(-1);
    expect(m.findFile("C:\\otro\\PROGRESS.md")?.id).toBe(-2);
    expect(m.findFile("C:\\juego\\x.md")).toBeNull();
  });

  it("al reabrir una cerrada vuelve con su archivo", () => {
    const m = new TabsModel();
    m.open(tab(1));
    m.open(file(-1, "C:\\juego\\PROGRESS.md"));
    m.close(-1);
    expect(m.takeClosed()?.file).toBe("C:\\juego\\PROGRESS.md");
  });
});

describe("cuadrícula y pestañas cerradas", () => {
  const make = () => {
    const m = new TabsModel();
    for (const id of [1, 2, 3]) m.open({ id, shell: "cmd", cwd: null });
    return m;
  };

  it("recuerda dónde estaba y qué enseñaba la pestaña cerrada", () => {
    const m = make();
    m.close(2, { text: "hola" });
    expect(m.takeClosed()).toMatchObject({ index: 1, text: "hola" });
  });

  it("cycle salta las que no están a la vista", () => {
    const m = make();
    m.activate(1);
    expect(m.cycle(1, (id) => id !== 2)?.id).toBe(3);
    expect(m.cycle(-1, (id) => id !== 2)?.id).toBe(1);
    expect(m.cycle(1, () => false)?.id).toBe(1);
  });
});
