import { describe, expect, it } from "vitest";
import {
  availableTransitions,
  benefitLabel,
  canPrepareCampaign,
  canTransition,
  checkBenefit,
  checkTransition,
  defaultBenefit,
  duplicateDates,
  duplicateName,
  editMode,
  effectiveStatus,
  isBenefitAllowed,
  isEndsAtExtension,
  nextLiveEndsAt,
  PROMOTION_STATUSES,
  type PromotionTiming,
} from "@/server/modules/promotions/domain";
import { formToObject } from "@/server/lib/validation";
import { PROMOTION_CLEARABLE_FIELDS, promotionDraftSchema, promotionLiveSchema } from "@/server/modules/promotions/schemas";

const NOW = new Date("2026-12-14T15:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const ahead = (days: number) => new Date(NOW.getTime() + days * DAY);
const promo = (status: PromotionTiming["status"], startsAt = ago(1), endsAt: Date | null = ahead(10)): PromotionTiming => ({ status, startsAt, endsAt });

describe("transiciones (PRO-RN-01)", () => {
  it("matriz: DRAFT→ACTIVE, ACTIVE⇄PAUSED, ACTIVE|PAUSED→ENDED, ENDED terminal", () => {
    const allowed = PROMOTION_STATUSES.flatMap((from) => PROMOTION_STATUSES.filter((to) => canTransition(from, to)).map((to) => `${from}>${to}`));
    expect(allowed.sort()).toEqual(["ACTIVE>ENDED", "ACTIVE>PAUSED", "DRAFT>ACTIVE", "PAUSED>ACTIVE", "PAUSED>ENDED"]);
  });

  it("checkTransition: vencida por fecha → ALREADY_ENDED; borrador con fin vencido → END_IN_PAST", () => {
    expect(checkTransition(promo("ACTIVE", ago(5), ago(1)), "PAUSED", NOW)).toBe("ALREADY_ENDED");
    expect(checkTransition(promo("PAUSED", ago(5), ago(1)), "ACTIVE", NOW)).toBe("ALREADY_ENDED");
    expect(checkTransition(promo("ENDED"), "ACTIVE", NOW)).toBe("ALREADY_ENDED");
    expect(checkTransition(promo("DRAFT", ago(5), ago(1)), "ACTIVE", NOW)).toBe("END_IN_PAST");
    expect(checkTransition(promo("DRAFT"), "PAUSED", NOW)).toBe("NOT_ALLOWED");
    expect(checkTransition(promo("DRAFT"), "ENDED", NOW)).toBe("NOT_ALLOWED");
    expect(checkTransition(promo("DRAFT"), "ACTIVE", NOW)).toBeNull();
    expect(checkTransition(promo("ACTIVE", ahead(3)), "PAUSED", NOW)).toBeNull();
  });

  it("availableTransitions ofrece solo lo válido ahora", () => {
    expect(availableTransitions(promo("DRAFT"), NOW)).toEqual(["ACTIVE"]);
    expect(availableTransitions(promo("ACTIVE"), NOW)).toEqual(["PAUSED", "ENDED"]);
    expect(availableTransitions(promo("PAUSED"), NOW)).toEqual(["ACTIVE", "ENDED"]);
    expect(availableTransitions(promo("ACTIVE", ago(5), ago(1)), NOW)).toEqual([]);
    expect(availableTransitions(promo("DRAFT", ago(5), ago(1)), NOW)).toEqual([]);
  });
});

describe("estado efectivo (PRO-RN-02, sin cron)", () => {
  it("ACTIVE o PAUSED con fin vencido se ven ENDED; el borde endsAt = now ya es ENDED", () => {
    expect(effectiveStatus(promo("ACTIVE", ago(5), ago(1)), NOW)).toBe("ENDED");
    expect(effectiveStatus(promo("PAUSED", ago(5), ago(1)), NOW)).toBe("ENDED");
    expect(effectiveStatus(promo("ACTIVE", ago(5), NOW), NOW)).toBe("ENDED");
    expect(effectiveStatus(promo("ACTIVE", ago(5), new Date(NOW.getTime() + 1)), NOW)).toBe("ACTIVE");
  });

  it("ACTIVE con inicio futuro es SCHEDULED; sin fin sigue vigente", () => {
    expect(effectiveStatus(promo("ACTIVE", ahead(2)), NOW)).toBe("SCHEDULED");
    expect(effectiveStatus(promo("ACTIVE", NOW), NOW)).toBe("ACTIVE");
    expect(effectiveStatus(promo("ACTIVE", ago(400), null), NOW)).toBe("ACTIVE");
    expect(effectiveStatus(promo("PAUSED", ahead(2)), NOW)).toBe("PAUSED");
  });

  it("DRAFT sigue DRAFT aunque sus fechas pasaron; ENDED es ENDED", () => {
    expect(effectiveStatus(promo("DRAFT", ago(5), ago(1)), NOW)).toBe("DRAFT");
    expect(effectiveStatus(promo("ENDED", ago(5), ahead(5)), NOW)).toBe("ENDED");
  });

  it("CA-PRO-02: solo una promoción vigente admite campañas", () => {
    expect(canPrepareCampaign(promo("ACTIVE"), NOW)).toBe(true);
    expect(canPrepareCampaign(promo("ACTIVE", ago(5), ago(1)), NOW)).toBe(false);
    expect(canPrepareCampaign(promo("ACTIVE", ahead(1)), NOW)).toBe(false);
    for (const s of ["DRAFT", "PAUSED", "ENDED"] as const) expect(canPrepareCampaign(promo(s), NOW)).toBe(false);
  });
});

describe("edición por estado", () => {
  it("DRAFT todo; ACTIVE/PAUSED/programada solo campos publicados; finalizada nada", () => {
    expect(editMode(promo("DRAFT", ago(5), ago(1)), NOW)).toBe("ALL");
    expect(editMode(promo("ACTIVE"), NOW)).toBe("LIVE");
    expect(editMode(promo("ACTIVE", ahead(1)), NOW)).toBe("LIVE");
    expect(editMode(promo("PAUSED"), NOW)).toBe("LIVE");
    expect(editMode(promo("ACTIVE", ago(5), ago(1)), NOW)).toBe("NONE");
    expect(editMode(promo("ENDED"), NOW)).toBe("NONE");
  });

  it("el fin solo se extiende", () => {
    expect(isEndsAtExtension(ahead(5), ahead(6))).toBe(true);
    expect(isEndsAtExtension(ahead(5), ahead(5))).toBe(true);
    expect(isEndsAtExtension(ahead(5), null)).toBe(true);
    expect(isEndsAtExtension(null, null)).toBe(true);
    expect(isEndsAtExtension(ahead(5), ahead(4))).toBe(false);
    expect(isEndsAtExtension(null, ahead(30))).toBe(false);
  });

  it("B-1: en vivo, sin fecha se conserva el fin; solo noEnd lo quita (y manda sobre la fecha)", () => {
    expect(nextLiveEndsAt(ahead(5), null, false)).toEqual(ahead(5));
    expect(nextLiveEndsAt(ahead(5), ahead(8), false)).toEqual(ahead(8));
    expect(nextLiveEndsAt(ahead(5), null, true)).toBeNull();
    expect(nextLiveEndsAt(ahead(5), ahead(5), true)).toBeNull();
    expect(nextLiveEndsAt(null, null, false)).toBeNull();
  });
});

describe("beneficio (PRO-RN-04) y plantillas (PRO-03)", () => {
  it("valida rangos", () => {
    expect(checkBenefit({ benefitType: "PERCENT", benefitValue: 0, benefitText: null })).toBe("PERCENT_RANGE");
    expect(checkBenefit({ benefitType: "PERCENT", benefitValue: 101, benefitText: null })).toBe("PERCENT_RANGE");
    expect(checkBenefit({ benefitType: "PERCENT", benefitValue: 1.5, benefitText: null })).toBe("PERCENT_RANGE");
    expect(checkBenefit({ benefitType: "PERCENT", benefitValue: null, benefitText: null })).toBe("PERCENT_RANGE");
    expect(checkBenefit({ benefitType: "PERCENT", benefitValue: 100, benefitText: null })).toBeNull();
    expect(checkBenefit({ benefitType: "FIXED_AMOUNT", benefitValue: 0, benefitText: null })).toBe("AMOUNT_RANGE");
    expect(checkBenefit({ benefitType: "FIXED_AMOUNT", benefitValue: 1, benefitText: null })).toBeNull();
    expect(checkBenefit({ benefitType: "CUSTOM", benefitValue: null, benefitText: "  " })).toBe("TEXT_REQUIRED");
    expect(checkBenefit({ benefitType: "CUSTOM", benefitValue: null, benefitText: "x".repeat(121) })).toBe("TEXT_TOO_LONG");
    expect(checkBenefit({ benefitType: "CUSTOM", benefitValue: null, benefitText: "x".repeat(120) })).toBeNull();
  });

  it("cada plantilla preconfigura su beneficio", () => {
    expect(defaultBenefit("PERCENT")).toBe("PERCENT");
    expect(defaultBenefit("FIXED")).toBe("FIXED_AMOUNT");
    expect(defaultBenefit("CUSTOM")).toBe("CUSTOM");
    expect(isBenefitAllowed("FREQUENCY", "CUSTOM")).toBe(true);
    expect(isBenefitAllowed("FREQUENCY", "FIXED_AMOUNT")).toBe(false);
    expect(isBenefitAllowed("PERCENT", "CUSTOM")).toBe(false);
    expect(isBenefitAllowed("INACTIVE", "FIXED_AMOUNT")).toBe(true);
  });

  it("etiqueta del beneficio con la moneda del negocio", () => {
    expect(benefitLabel({ benefitType: "PERCENT", benefitValue: 15, benefitText: null }, "CRC")).toBe("15 % de descuento");
    const crc = benefitLabel({ benefitType: "FIXED_AMOUNT", benefitValue: 200_000, benefitText: null }, "CRC");
    expect(crc).toMatch(/^₡\s?2\s?000 de descuento$/u);
    expect(benefitLabel({ benefitType: "CUSTOM", benefitValue: null, benefitText: "Lavado gratis" }, "CRC")).toBe("Lavado gratis");
  });
});

describe("duplicar (PRO-RN-01)", () => {
  it("nombre con sufijo sin pasar 80 caracteres", () => {
    expect(duplicateName("Verano")).toBe("Verano (copia)");
    expect(duplicateName("x".repeat(80))).toHaveLength(80);
  });

  it("empieza hoy (o en su inicio futuro) y conserva la duración", () => {
    const today = new Date("2026-12-14T06:00:00Z");
    expect(duplicateDates({ startsAt: ago(30), endsAt: ago(20) }, today)).toEqual({ startsAt: today, endsAt: new Date(today.getTime() + 10 * DAY) });
    expect(duplicateDates({ startsAt: ahead(5), endsAt: null }, today)).toEqual({ startsAt: ahead(5), endsAt: null });
  });
});

describe("esquema del formulario", () => {
  const base = { template: "PERCENT", name: "Diciembre", benefitType: "PERCENT", startDate: "2026-12-14" };

  it("CA-PRO-01: porcentaje 0 → 'El porcentaje debe estar entre 1 y 100'", () => {
    const r = promotionDraftSchema.safeParse({ ...base, percent: "0" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({ path: ["percent"], message: "El porcentaje debe estar entre 1 y 100" });
  });

  it("normaliza el beneficio: monto en centavos, texto solo en CUSTOM", () => {
    expect(promotionDraftSchema.parse({ ...base, percent: "15", amount: "99", benefitText: "x" })).toMatchObject({ benefitValue: 15, benefitText: null });
    expect(promotionDraftSchema.parse({ ...base, template: "FIXED", benefitType: "FIXED_AMOUNT", amount: "2000,50" })).toMatchObject({ benefitValue: 200_050 });
    expect(promotionDraftSchema.parse({ ...base, template: "CUSTOM", benefitType: "CUSTOM", benefitText: "  Lavado gratis " })).toMatchObject({ benefitValue: null, benefitText: "Lavado gratis" });
  });

  it("rechaza beneficio ajeno a la plantilla y fin antes del inicio", () => {
    expect(promotionDraftSchema.safeParse({ ...base, benefitType: "CUSTOM", benefitText: "x" }).error?.issues[0]?.path).toEqual(["benefitType"]);
    expect(promotionDraftSchema.safeParse({ ...base, percent: "10", endDate: "2026-12-13" }).error?.issues[0]?.path).toEqual(["endDate"]);
    expect(promotionDraftSchema.safeParse({ ...base, percent: "10", endDate: "2026-12-14" }).success).toBe(true);
  });
});

describe("esquema de la edición en vivo (B-1)", () => {
  it("omitido = conservar (undefined); vacío = borrar (null); noEnd solo con la casilla marcada", () => {
    expect(promotionLiveSchema.parse({})).toEqual({ description: undefined, terms: undefined, endDate: null, noEnd: false });
    expect(promotionLiveSchema.parse({ description: "", terms: "  ", endDate: "" })).toEqual({ description: null, terms: null, endDate: null, noEnd: false });
    expect(promotionLiveSchema.parse({ description: " Hola ", noEnd: "on", endDate: "2026-12-20" })).toEqual({
      description: "Hola",
      terms: undefined,
      endDate: "2026-12-20",
      noEnd: true,
    });
  });

  it("el formulario envía description/terms vacíos (para poder borrarlos) y omite la fecha vacía", () => {
    const form = new FormData();
    form.set("description", "");
    form.set("terms", "Válido lunes");
    form.set("endDate", "");
    const input = formToObject(form, { keepEmpty: PROMOTION_CLEARABLE_FIELDS });
    expect(input).toEqual({ description: "", terms: "Válido lunes", endDate: undefined });
    expect(promotionLiveSchema.parse(input)).toMatchObject({ description: null, terms: "Válido lunes", endDate: null, noEnd: false });
    // Sin keepEmpty, el comportamiento de siempre: vacío = undefined.
    expect(formToObject(form).description).toBeUndefined();
  });
});
