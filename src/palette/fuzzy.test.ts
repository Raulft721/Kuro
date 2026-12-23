import { describe, expect, it } from "vitest";
import { fold, rank, score } from "./fuzzy";

const items = (...labels: string[]) => labels.map((label) => ({ label }));
const names = (query: string, list: { label: string }[]) => rank(list, query).map((i) => i.label);

describe("búsqueda difusa", () => {
  it("no distingue mayúsculas ni acentos", () => {
    expect(fold("Cuadrícula PESTAÑA")).toBe("cuadricula pestana");
    expect(score("cuadri", "Cuadrícula de terminales")).not.toBeNull();
    expect(score("pestana", "Cerrar pestaña")).not.toBeNull();
  });
  it("admite letras salteadas, en orden", () => {
    expect(score("cdr", "Cuadrícula")).not.toBeNull();
    expect(score("rdc", "Cuadrícula")).toBeNull();
  });
  it("todas las palabras tienen que encajar, en cualquier orden", () => {
    expect(score("cmd nueva", "Nueva pestaña: cmd")).not.toBeNull();
    expect(score("nueva zoom", "Nueva pestaña: cmd")).toBeNull();
  });
  it("sin texto deja la lista como está", () => {
    expect(names("", items("b", "a"))).toEqual(["b", "a"]);
  });
  it("el trozo seguido va antes que las letras sueltas", () => {
    const list = items("Cerrar una pestaña de datos", "Cuadrícula de terminales");
    expect(names("cuad", list)[0]).toBe("Cuadrícula de terminales");
    expect(names("zoom", items("Zona de ombligo", "Zoom: acercar"))[0]).toBe("Zoom: acercar");
  });
  it("el principio de palabra puntúa más que el medio", () => {
    expect(names("err", items("Perro", "Errores"))).toEqual(["Errores", "Perro"]);
  });
  it("en las rutas solo vale el trozo exacto, y el nombre gana", () => {
    const list = [
      { label: "Pestaña 1: src", keywords: ["C:\\proyectos\\juego\\src"] },
      { label: "Pestaña 2: juego", keywords: ["C:\\proyectos\\juego"] },
    ];
    expect(names("juego", list)).toEqual(["Pestaña 2: juego", "Pestaña 1: src"]);
    expect(names("pyjg", list)).toEqual([]);
  });
});
