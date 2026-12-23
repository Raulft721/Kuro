import { describe, expect, it } from "vitest";
import { BlockBuilder, blockAt, blockStatus, collapseError, isWarningLine, outputText, type Row } from "./blocks";

const rows = (...t: (string | [string, boolean])[]): Row[] =>
  t.map((x) => (typeof x === "string" ? { text: x, wrapped: false } : { text: x[0], wrapped: x[1] }));

// Salida real de PowerShell 5.1 al escribir `claud`.
const claud = rows(
  "claud : El término 'claud' no se reconoce como nombre de un cmdlet, función, archivo de script o programa",
  ["ejecutable. Compruebe si escribió correctamente el nombre o, si incluyó una ruta de acceso, compruebe que dicha", true],
  ["ruta es correcta e inténtelo de nuevo.", true],
  "En línea: 1 Carácter: 1",
  "+ claud",
  "+ ~~~~~",
  "    + CategoryInfo          : ObjectNotFound: (claud:String) [], CommandNotFoundException",
  "    + FullyQualifiedErrorId : CommandNotFoundException",
  "",
);

describe("collapseError", () => {
  it("en PowerShell deja el mensaje entero y oculta desde `En línea:`", () => {
    const c = collapseError(claud);
    expect(c).toEqual({ from: 3, to: 8, lines: 5 });
  });

  it("entiende el error de un script y el inglés", () => {
    const script = rows("Boom", "En C:\\x\\a.ps1:3 Carácter:1", "+ throw 'Boom'");
    expect(collapseError(script)?.from).toBe(1);
    const en = rows("x : not recognized", "At line:1 char:1", "+ x");
    expect(collapseError(en)?.from).toBe(1);
  });

  it("sin formato de PowerShell deja solo la primera línea (con sus continuaciones)", () => {
    const r = rows("fatal: no es un repositorio", ["segunda parte de la misma línea", true], "pista: haz git init", "otra");
    expect(collapseError(r)).toEqual({ from: 2, to: 4, lines: 2 });
  });

  it("salta las filas vacías del principio", () => {
    const r = rows("", "Error", "detalle");
    expect(collapseError(r)).toEqual({ from: 2, to: 3, lines: 1 });
  });

  it("no oculta nada si solo hay una línea o la salida está vacía", () => {
    expect(collapseError(rows("solo una", ""))).toBeNull();
    expect(collapseError(rows("", ""))).toBeNull();
    expect(collapseError([])).toBeNull();
  });

  it("no cuenta las filas vacías del final", () => {
    const c = collapseError(rows("a", "b", "", ""));
    expect(c).toEqual({ from: 1, to: 2, lines: 1 });
  });
});

describe("isWarningLine", () => {
  it("reconoce los avisos de PowerShell", () => {
    expect(isWarningLine("WARNING: cuidado")).toBe(true);
    expect(isWarningLine("ADVERTENCIA: cuidado")).toBe(true);
    expect(isWarningLine("  advertencia: cuidado")).toBe(true);
    expect(isWarningLine("sin ADVERTENCIA: al principio")).toBe(false);
    expect(isWarningLine("dir")).toBe(false);
  });
});

describe("blockStatus", () => {
  it("rojo, verde o sin color", () => {
    expect(blockStatus(1, false)).toBe("error");
    expect(blockStatus(-1073741510, false)).toBe("error");
    expect(blockStatus(0, false)).toBe("ok");
    expect(blockStatus(null, false)).toBe("plain");
    expect(blockStatus(1, true)).toBe("plain");
  });
});

describe("BlockBuilder", () => {
  const A = { kind: "A" } as const;
  const B = { kind: "B" } as const;
  const C = { kind: "C" } as const;
  const D = (exitCode: number | null) => ({ kind: "D", exitCode }) as const;

  it("construye un bloque con la secuencia de PowerShell", () => {
    const b = new BlockBuilder<number>();
    expect(b.mark(A, 0, 0)).toBeNull();
    expect(b.mark(B, 0, 3)).toBeNull();
    expect(b.running).toBe(false);
    expect(b.mark(C, 0, 8)).toBeNull(); // el cursor sigue en la línea del comando
    expect(b.running).toBe(true);
    const block = b.mark(D(1), 5, 0);
    expect(block).toEqual({
      prompt: 0,
      input: 0,
      inputCol: 3,
      exec: { pos: 0, atLineStart: false },
      end: { pos: 5, atLineStart: true },
      exitCode: 1,
      fullscreen: false,
    });
    expect(b.running).toBe(false);
  });

  it("en cmd no hay marca C: el bloque sale sin exec", () => {
    const b = new BlockBuilder<number>();
    b.mark(A, 0, 0);
    b.mark(B, 0, 2);
    const block = b.mark(D(null), 3, 0);
    expect(block?.exec).toBeNull();
    expect(block?.exitCode).toBeNull();
  });

  it("encadena bloques y descarta lo incompleto", () => {
    const b = new BlockBuilder<number>();
    expect(b.mark(D(null), 0, 0)).toBeNull(); // D sin prompt previo
    b.mark(A, 0, 0);
    b.mark(B, 0, 2);
    b.mark(C, 0, 5);
    expect(b.mark(D(0), 2, 0)).not.toBeNull();
    expect(b.mark(D(null), 2, 0)).toBeNull(); // un segundo D no repite el bloque
    b.mark(A, 2, 0);
    b.mark(A, 3, 0); // un prompt nuevo sin cerrar el anterior lo olvida
    b.mark(B, 3, 2);
    b.mark(C, 3, 5);
    expect(b.mark(D(0), 4, 0)?.prompt).toBe(3);
  });

  it("recuerda si hubo pantalla completa durante el comando", () => {
    const b = new BlockBuilder<number>();
    b.mark(A, 0, 0);
    b.mark(B, 0, 2);
    b.enterFullscreen(); // aún no corre ningún comando: no cuenta
    b.mark(C, 0, 8);
    b.enterFullscreen();
    expect(b.mark(D(0), 9, 0)?.fullscreen).toBe(true);
    b.mark(A, 9, 0);
    b.mark(B, 9, 2);
    b.mark(C, 9, 8);
    expect(b.mark(D(0), 10, 0)?.fullscreen).toBe(false);
  });
});

describe("blockAt", () => {
  const blocks = [
    { start: 0, end: 3 },
    { start: 3, end: 10 },
    { start: 12, end: 14 },
  ];
  it("busca el bloque de una fila", () => {
    expect(blockAt(blocks, 0)).toBe(blocks[0]);
    expect(blockAt(blocks, 3)).toBe(blocks[1]);
    expect(blockAt(blocks, 9)).toBe(blocks[1]);
    expect(blockAt(blocks, 10)).toBeNull();
    expect(blockAt(blocks, 13)).toBe(blocks[2]);
    expect(blockAt(blocks, 14)).toBeNull();
    expect(blockAt([], 0)).toBeNull();
  });
});

describe("outputText", () => {
  it("une continuaciones y quita vacíos del final", () => {
    expect(outputText(rows("uno  ", ["dos", true], "tres", "", ""))).toBe("unodos\ntres");
    expect(outputText([])).toBe("");
  });
});
