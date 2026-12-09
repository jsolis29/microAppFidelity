import { describe, expect, it } from "vitest";
import { COUNTRY_OPTIONS, CURRENCY_OPTIONS, LOCALE_DEFAULTS, TIMEZONE_OPTIONS, withCurrent } from "@/lib/locale-options";
import { businessProfileSchema } from "@/server/modules/businesses/schemas";
import { platformSettingsSchema } from "@/server/modules/platform/service";

const profile = {
  name: "Café Prueba",
  category: "CAFE",
  primaryColor: "#18181B",
  secondaryColor: "#F59E0B",
  ...LOCALE_DEFAULTS,
};

describe("opciones de país, zona horaria y moneda", () => {
  it("por defecto es Costa Rica, hora de América Central y colones", () => {
    expect(LOCALE_DEFAULTS).toEqual({ country: "CR", timezone: "America/Costa_Rica", currency: "CRC" });
    expect(COUNTRY_OPTIONS[0]).toEqual({ value: "CR", label: "Costa Rica" });
    expect(TIMEZONE_OPTIONS[0]?.value).toBe("America/Costa_Rica");
    expect(TIMEZONE_OPTIONS[0]?.label).toContain("América Central");
    expect(CURRENCY_OPTIONS[0]?.value).toBe("CRC");
    expect(CURRENCY_OPTIONS[0]?.label).toContain("Colón");
  });

  it("la configuración de plataforma sin guardar usa los valores de Costa Rica", () => {
    const { general } = platformSettingsSchema.parse({});
    expect(general).toMatchObject({ defaultCountry: "CR", defaultTimezone: "America/Costa_Rica", defaultCurrency: "CRC" });
    expect(platformSettingsSchema.parse({ general: { platformName: "SelloClub" } }).general.defaultCountry).toBe("CR");
  });

  it("todas las opciones pasan la validación del negocio", () => {
    for (const o of COUNTRY_OPTIONS) expect(businessProfileSchema.safeParse({ ...profile, country: o.value }).success, o.value).toBe(true);
    for (const o of TIMEZONE_OPTIONS) expect(businessProfileSchema.safeParse({ ...profile, timezone: o.value }).success, o.value).toBe(true);
    for (const o of CURRENCY_OPTIONS) expect(businessProfileSchema.safeParse({ ...profile, currency: o.value }).success, o.value).toBe(true);
  });

  it("no repite valores", () => {
    for (const list of [COUNTRY_OPTIONS, TIMEZONE_OPTIONS, CURRENCY_OPTIONS]) {
      expect(new Set(list.map((o) => o.value)).size).toBe(list.length);
    }
  });

  it("withCurrent conserva un valor guardado que no está en la lista", () => {
    expect(withCurrent(COUNTRY_OPTIONS, "CR")).toBe(COUNTRY_OPTIONS);
    expect(withCurrent(COUNTRY_OPTIONS, undefined)).toBe(COUNTRY_OPTIONS);
    const out = withCurrent(COUNTRY_OPTIONS, "BR");
    expect(out[0]).toEqual({ value: "BR", label: "BR" });
    expect(out).toHaveLength(COUNTRY_OPTIONS.length + 1);
  });
});
