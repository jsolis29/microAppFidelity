import { describe, expect, it } from "vitest";
import { cedulaSchema, digitsOf, isValidCedula, normalizeCedula } from "@/server/lib/cedula";

describe("digitsOf", () => {
  it.each([
    ["1-1489-0565", "114890565"],
    [" 1 1489 0565 ", "114890565"],
    ["114.890.565", "114890565"],
    ["abc123", "123"],
  ])("descarta separadores: %s → %s", (raw, expected) => {
    expect(digitsOf(raw)).toBe(expected);
  });
});

describe("isValidCedula", () => {
  it.each(["114890565", "100000001", "900000009"])("física válida (9 dígitos): %s", (c) => {
    expect(isValidCedula(c)).toBe(true);
  });

  it.each(["11223344556", "112233445566"])("DIMEX válido (11-12 dígitos): %s", (c) => {
    expect(isValidCedula(c)).toBe(true);
  });

  it.each([
    ["", "vacío"],
    ["12345678", "8 dígitos"],
    ["1234567890", "10 dígitos (jurídica, no aceptada)"],
    ["1112233445566", "13 dígitos"],
    ["012345678", "física con cero inicial"],
    ["11489056a", "contiene letra"],
  ])("inválida: %s (%s)", (c) => {
    expect(isValidCedula(c)).toBe(false);
  });
});

describe("normalizeCedula", () => {
  it("devuelve la forma canónica si es válida", () => {
    expect(normalizeCedula("1-1489-0565")).toBe("114890565");
  });
  it("devuelve null si es inválida tras normalizar", () => {
    expect(normalizeCedula("1-234-5678")).toBeNull(); // 8 dígitos
    expect(normalizeCedula("")).toBeNull();
  });
});

describe("cedulaSchema", () => {
  it("acepta y normaliza (guarda solo dígitos)", () => {
    expect(cedulaSchema.parse("1-1489-0565")).toBe("114890565");
  });
  it("acepta DIMEX", () => {
    expect(cedulaSchema.parse("11223344556")).toBe("11223344556");
  });
  it("rechaza formato inválido", () => {
    expect(cedulaSchema.safeParse("12345678").success).toBe(false);
    expect(cedulaSchema.safeParse("   ").success).toBe(false);
  });
});
