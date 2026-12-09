import { describe, expect, it } from "vitest";
import { contrast, INK_FALLBACK, inkOn, textOn } from "@/lib/color";

describe("contraste WCAG", () => {
  it("negro sobre blanco es 21:1 y es simétrico", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
  });

  it("la paleta de la app cumple AA para texto", () => {
    expect(contrast("#645f70", "#f2f3f5")).toBeGreaterThanOrEqual(4.5); // lápiz sobre papel
    expect(contrast("#5a2d82", "#ffffff")).toBeGreaterThanOrEqual(4.5); // tinta sobre blanco
  });
});

describe("textOn", () => {
  it("blanco sobre colores oscuros, grafito sobre claros", () => {
    expect(textOn("#3b2a20")).toBe("#ffffff");
    expect(textOn("#f2b544")).toBe(INK_FALLBACK);
  });
});

describe("inkOn", () => {
  it("elige el color de marca con más contraste sobre el papel", () => {
    expect(inkOn("#ffffff", ["#f2b544", "#3b2a20"])).toBe("#3b2a20");
  });

  it("usa grafito si ningún color de marca alcanza 3:1", () => {
    expect(inkOn("#ffffff", ["#f2b544", "#ffe08a"])).toBe(INK_FALLBACK);
  });

  it("ignora valores que no son hex de 6 dígitos", () => {
    expect(inkOn("#ffffff", ["red", "#5a2d82"])).toBe("#5a2d82");
  });
});
