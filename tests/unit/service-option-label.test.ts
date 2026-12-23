import { describe, expect, it } from "vitest";
import { formatMoney, serviceOptionLabel } from "@/i18n";

describe("serviceOptionLabel", () => {
  it("nombre, duración y precio", () => {
    expect(serviceOptionLabel({ name: "Corte", durationMinutes: 30, priceCents: 750_000 }, "CRC")).toBe(`Corte · 30 min · ${formatMoney(750_000, "CRC")}`);
  });

  it("sin precio no muestra el precio (sesión de un paquete)", () => {
    expect(serviceOptionLabel({ name: "Sesión de paquete", durationMinutes: 60, priceCents: null }, "CRC")).toBe("Sesión de paquete · 60 min");
  });

  it("precio 0 sí se muestra (es un precio, no la falta de uno)", () => {
    expect(serviceOptionLabel({ name: "Valoración", durationMinutes: 15, priceCents: 0 }, "CRC")).toContain(formatMoney(0, "CRC"));
  });
});
