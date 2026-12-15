import { describe, expect, it } from "vitest";
import {
  centsToPriceInput,
  isAppointmentsEnabled,
  isValidServiceDuration,
  overrideToValue,
  parsePriceToCents,
  valueToOverride,
} from "@/server/modules/barbershop/domain";
import { currencySymbol, formatMoney } from "@/i18n";

describe("isAppointmentsEnabled", () => {
  it("sin anulación: solo barberías, salones de belleza y lavacarros", () => {
    expect(isAppointmentsEnabled({ category: "BARBERSHOP", appointmentsEnabled: null })).toBe(true);
    expect(isAppointmentsEnabled({ category: "BARBERSHOP", appointmentsEnabled: undefined })).toBe(true);
    expect(isAppointmentsEnabled({ category: "CAFE", appointmentsEnabled: null })).toBe(false);
    expect(isAppointmentsEnabled({ category: "BEAUTY_SALON", appointmentsEnabled: null })).toBe(true);
    expect(isAppointmentsEnabled({ category: "CAR_WASH", appointmentsEnabled: null })).toBe(true);
    expect(isAppointmentsEnabled({ category: "RESTAURANT", appointmentsEnabled: null })).toBe(false);
  });

  it("la anulación manda sobre la categoría", () => {
    expect(isAppointmentsEnabled({ category: "CAFE", appointmentsEnabled: true })).toBe(true);
    expect(isAppointmentsEnabled({ category: "BARBERSHOP", appointmentsEnabled: false })).toBe(false);
  });

  it("modo del formulario ↔ valor guardado", () => {
    expect(overrideToValue("auto")).toBeNull();
    expect(overrideToValue("on")).toBe(true);
    expect(overrideToValue("off")).toBe(false);
    for (const m of ["auto", "on", "off"] as const) expect(valueToOverride(overrideToValue(m))).toBe(m);
  });
});

describe("precio", () => {
  it("convierte unidades a centavos", () => {
    expect(parsePriceToCents("7500")).toBe(750_000);
    expect(parsePriceToCents(" 7500 ")).toBe(750_000);
    expect(parsePriceToCents("0")).toBe(0);
    expect(parsePriceToCents("12.5")).toBe(1250);
    expect(parsePriceToCents("12,05")).toBe(1205);
  });

  it("rechaza formatos ambiguos o inválidos", () => {
    for (const bad of ["", "-1", "abc", "1.234,50", "12.345", "1,2,3", "12.", "1e3", "10000000000"]) {
      expect(parsePriceToCents(bad), bad).toBeNull();
    }
  });

  it("el valor del formulario vuelve a dar los mismos centavos", () => {
    for (const cents of [0, 5, 1250, 750_000, 99_999_999]) expect(parsePriceToCents(centsToPriceInput(cents))).toBe(cents);
  });

  it("formatea colones con ₡ y sin decimales cuando el monto es entero", () => {
    expect(formatMoney(750_000, "CRC").replace(/\s/g, " ")).toBe("₡7 500");
    expect(formatMoney(1250, "USD")).toContain("12,50");
  });

  it("muestra el símbolo de la moneda en la etiqueta del precio", () => {
    expect(currencySymbol("CRC")).toBe("₡");
    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol("NOPE")).toBe("NOPE");
  });
});

describe("duración del servicio", () => {
  it("5 a 480 minutos en múltiplos de 5", () => {
    expect(isValidServiceDuration(5)).toBe(true);
    expect(isValidServiceDuration(30)).toBe(true);
    expect(isValidServiceDuration(480)).toBe(true);
    for (const bad of [0, 4, 7, 485, 30.5, Number.NaN]) expect(isValidServiceDuration(bad), String(bad)).toBe(false);
  });
});
