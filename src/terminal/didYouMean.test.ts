import { describe, expect, it } from "vitest";
import { closest, commandName, correctCommand, distance, usage } from "./didYouMean";

const commands = ["claude", "cargo", "git", "gi", "gci", "ls", "npm", "node", "cd", "ver", "fase", "probar", "Get-ChildItem", "ipconfig"];
const none = new Map<string, number>();

describe("distance", () => {
  it("cuenta cambios, huecos e intercambios", () => {
    expect(distance("claud", "claude", 2)).toBe(1);
    expect(distance("gti", "git", 2)).toBe(1);
    expect(distance("abc", "abc", 2)).toBe(0);
    expect(distance("abc", "xyz", 2)).toBe(3);
    expect(distance("a", "abcdef", 2)).toBe(3);
  });
});

describe("closest", () => {
  it("propone el parecido", () => {
    expect(closest("claud", commands, none)).toBe("claude");
    expect(closest("Get-ChildItme", commands, none)).toBe("Get-ChildItem");
    expect(closest("ipconfg", commands, none)).toBe("ipconfig");
    expect(closest("probra", commands, none)).toBe("probar");
  });
  it("a igual distancia, el que más se usa", () => {
    expect(closest("gti", commands, usage(["git status", "git log", "gi x"]))).toBe("git");
    // Sin historial, el que solo tiene letras cambiadas de sitio.
    expect(closest("gti", commands, none)).toBe("git");
  });
  it("nada si no se parece de verdad", () => {
    expect(closest("zzzzzz", commands, none)).toBeNull();
    expect(closest("noexiste123", commands, none)).toBeNull();
    expect(closest("xy", commands, none)).toBeNull();
    expect(closest("clau", commands, none)).toBeNull(); // corto y a 2 letras
    expect(closest("git", commands, none)).toBeNull(); // existe
    expect(closest(".\\claud", commands, none)).toBeNull();
  });
});

describe("commandName", () => {
  it("quita la extensión y descarta lo raro", () => {
    expect(commandName("claude.exe")).toBe("claude");
    expect(commandName("npm.CMD")).toBe("npm");
    expect(commandName("cd..")).toBe("cd..");
    expect(commandName("C:")).toBeNull();
    expect(commandName("a b.exe")).toBeNull();
  });
});

describe("correctCommand", () => {
  it("mantiene los argumentos", () => {
    expect(correctCommand("claud --resume claud", "claud", "claude")).toBe("claude --resume claud");
    expect(correctCommand("cd x; gti log | more", "gti", "git")).toBe("cd x; git log | more");
  });
  it("null si no está como comando", () => {
    expect(correctCommand("echo claud", "claud", "claude")).toBeNull();
    expect(correctCommand("claudio", "claud", "claude")).toBeNull();
  });
});
