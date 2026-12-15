import { describe, expect, it } from "vitest";
import { formatPhone, isE164, normalizePhone } from "@/server/modules/messaging/phone";

const ok = (raw: string, country?: string) => {
  const r = normalizePhone(raw, country);
  if (!r.ok) throw new Error(`esperaba válido: ${raw} → ${r.reason}`);
  return r;
};

describe("normalizePhone (Costa Rica, país por defecto)", () => {
  it("CA-PRO-14: 8888-1234 → +50688881234", () => {
    expect(ok("8888-1234").e164).toBe("+50688881234");
  });

  it.each([
    "88881234",
    "8888 1234",
    "8888-1234",
    " 8888 - 1234 ",
    "(8888) 1234",
    "8888.1234",
    "+50688881234",
    "+506 8888 1234",
    "+506-8888-1234",
    "(+506) 8888-1234",
    "00506 8888 1234",
    "0050688881234",
    "506 8888 1234",
    "50688881234",
    "8888 1234",
  ])("tolera separadores y prefijos: %s", (raw) => {
    expect(ok(raw).e164).toBe("+50688881234");
  });

  it.each(["5", "6", "7", "8"])("móviles que empiezan con %s: WhatsApp probable", (d) => {
    const r = ok(`${d}0001111`);
    expect(r).toEqual({ ok: true, e164: `+506${d}0001111`, kind: "MOBILE", whatsappLikely: true });
  });

  it.each(["2", "4"])("fijos que empiezan con %s: válidos pero WhatsApp poco probable", (d) => {
    const r = ok(`${d}2223333`);
    expect(r).toEqual({ ok: true, e164: `+506${d}2223333`, kind: "LANDLINE", whatsappLikely: false });
    expect(ok(`+506 ${d}222 3333`).kind).toBe("LANDLINE");
  });

  it.each([
    ["0", "08881234"],
    ["1", "18881234"],
    ["3", "38881234"],
    ["9", "98881234"],
    ["7 dígitos", "8888123"],
    ["9 dígitos", "888812345"],
    ["+506 con 7 dígitos", "+5068888123"],
    ["+506 con 9 dígitos", "+506888812345"],
    ["+506 que empieza con 1", "+50618881234"],
    ["506 sin + con 7 dígitos", "5068888123"],
    ["número 800", "800-1234-567"],
    ["letras", "8888-12ab"],
    ["+ en medio", "8888+1234"],
    ["doble +", "++50688881234"],
    ["solo separadores", "- ( ) -"],
  ])("inválido (%s): %s", (_, raw) => {
    expect(normalizePhone(raw)).toEqual({ ok: false, reason: "INVALID" });
  });

  it.each([undefined, null, "", "   "])("vacío: %s", (raw) => {
    expect(normalizePhone(raw as string | null | undefined)).toEqual({ ok: false, reason: "EMPTY" });
  });

  it("el país por defecto es CR y no distingue mayúsculas", () => {
    expect(ok("88881234", "cr").e164).toBe("+50688881234");
  });
});

describe("normalizePhone (otros países)", () => {
  it("acepta números ya en E.164 (con + o 00)", () => {
    expect(ok("+1 (555) 123-4567", "US")).toEqual({ ok: true, e164: "+15551234567", kind: "UNKNOWN", whatsappLikely: true });
    expect(ok("0057 300 123 4567", "CO").e164).toBe("+573001234567");
    expect(ok("+52 55 1234 5678", "CR").e164).toBe("+525512345678");
  });

  it("un número nacional sin código de país no se puede normalizar fuera de CR", () => {
    expect(normalizePhone("3001234567", "CO")).toEqual({ ok: false, reason: "INVALID" });
    expect(normalizePhone("88881234", "CO")).toEqual({ ok: false, reason: "INVALID" });
    expect(normalizePhone("50688881234", "CO")).toEqual({ ok: false, reason: "INVALID" });
  });

  it("+506 siempre se valida con la regla de CR, sea cual sea el país del negocio", () => {
    expect(ok("+506 8888 1234", "CO").e164).toBe("+50688881234");
    expect(normalizePhone("+506 1234 5678", "CO")).toEqual({ ok: false, reason: "INVALID" });
  });

  it("rechaza E.164 demasiado corto, largo o con código 0", () => {
    expect(normalizePhone("+1234567", "US").ok).toBe(false);
    expect(normalizePhone("+1234567890123456", "US").ok).toBe(false);
    expect(normalizePhone("+0123456789", "US").ok).toBe(false);
    expect(ok("+12345678", "US").e164).toBe("+12345678");
    expect(ok("+123456789012345", "US").e164).toBe("+123456789012345");
  });
});

describe("isE164", () => {
  it("coincide con el CHECK de la base de datos", () => {
    expect(isE164("+50688881234")).toBe(true);
    expect(isE164("50688881234")).toBe(false);
    expect(isE164("+506 8888 1234")).toBe(false);
  });
});

describe("formatPhone (número legible para el cliente)", () => {
  it("agrupa un número de Costa Rica: +506 8888 1234", () => {
    expect(formatPhone("+50688881234")).toBe("+506 8888 1234");
  });
  it("deja igual otros países o valores no normalizados", () => {
    expect(formatPhone("+14155550123")).toBe("+14155550123");
    expect(formatPhone("8888-1234")).toBe("8888-1234");
  });
});
