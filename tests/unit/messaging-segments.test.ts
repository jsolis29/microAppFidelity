import { describe, expect, it } from "vitest";
import { es } from "@/i18n/es";
import { segmentInputSchema } from "@/server/modules/messaging/schemas";
import {
  computeReach,
  EXCLUSION_REASONS,
  exclusionReasonOf,
  firstName,
  withinFrequencyLimit,
  type ReachContext,
  type SegmentMember,
} from "@/server/modules/messaging/segments-domain";

const NOW = new Date("2026-12-14T15:00:00Z");
const daysAgo = (n: number, from = NOW) => new Date(from.getTime() - n * 86_400_000);

describe("segmentInputSchema: parámetros con defaults del PO", () => {
  it("aplica los defaults cuando faltan o vienen vacíos (formulario)", () => {
    expect(segmentInputSchema.parse({ segment: "FREQUENT" })).toEqual({ segment: "FREQUENT", minDays: 3, days: 90 });
    expect(segmentInputSchema.parse({ segment: "NEW", days: "" })).toEqual({ segment: "NEW", days: 30 });
    expect(segmentInputSchema.parse({ segment: "INACTIVE" })).toEqual({ segment: "INACTIVE", days: 45 });
    expect(segmentInputSchema.parse({ segment: "MIN_VISITS" })).toEqual({ segment: "MIN_VISITS", minDays: 5, days: 180 });
    expect(segmentInputSchema.parse({ segment: "NEAR_REWARD" })).toEqual({ segment: "NEAR_REWARD", maxMissing: 2 });
    expect(segmentInputSchema.parse({ segment: "ALL", days: "9" })).toEqual({ segment: "ALL" });
  });

  it("convierte texto del formulario a enteros", () => {
    expect(segmentInputSchema.parse({ segment: "FREQUENT", minDays: "4", days: "60" })).toEqual({ segment: "FREQUENT", minDays: 4, days: 60 });
  });

  it("rechaza valores fuera de rango, decimales, segmentos desconocidos y BIRTHDAY (P2)", () => {
    const bad = [
      { segment: "NEW", days: "0" },
      { segment: "NEW", days: "731" },
      { segment: "INACTIVE", days: "1.5" },
      { segment: "INACTIVE", days: "abc" },
      { segment: "NEAR_REWARD", maxMissing: "0" },
      { segment: "BIRTHDAY" },
      { segment: "NOPE" },
      {},
    ];
    for (const b of bad) expect(segmentInputSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });

  it("las visitas mínimas no superan los días de la ventana (error en minDays)", () => {
    const r = segmentInputSchema.safeParse({ segment: "MIN_VISITS", minDays: "31", days: "30" });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]).toMatchObject({ path: ["minDays"], message: es.segments.errors.minDaysOverDays });
  });
});

describe("withinFrequencyLimit (PRO-RN-25: máx. 2 cada 30 días, 7 días entre uno y otro)", () => {
  it("sin envíos se puede", () => {
    expect(withinFrequencyLimit([], NOW)).toBe(true);
  });

  it("un envío hace exactamente 7 días: se puede; hace 6 días y 23 h: no", () => {
    expect(withinFrequencyLimit([daysAgo(7)], NOW)).toBe(true);
    expect(withinFrequencyLimit([new Date(daysAgo(7).getTime() + 3_600_000)], NOW)).toBe(false);
  });

  it("dos envíos en los últimos 30 días: límite alcanzado aunque el último sea viejo", () => {
    expect(withinFrequencyLimit([daysAgo(20), daysAgo(10)], NOW)).toBe(false);
  });

  it("un envío de hace exactamente 30 días ya no cuenta en la ventana", () => {
    expect(withinFrequencyLimit([daysAgo(30), daysAgo(10)], NOW)).toBe(true);
    expect(withinFrequencyLimit([new Date(daysAgo(30).getTime() + 1), daysAgo(10)], NOW)).toBe(false);
  });

  it("ignora envíos futuros y respeta límites configurados más estrictos", () => {
    expect(withinFrequencyLimit([new Date(NOW.getTime() + 86_400_000)], NOW)).toBe(true);
    expect(withinFrequencyLimit([daysAgo(10)], NOW, { maxMessages: 1, windowDays: 30, minGapDays: 7 })).toBe(false);
  });
});

let seq = 0;
function member(over: Partial<SegmentMember> = {}): SegmentMember {
  seq++;
  const phone = over.phoneE164 === undefined ? `+5068800${String(seq).padStart(4, "0")}` : over.phoneE164;
  return {
    profileId: `00000000-0000-7000-8000-${String(seq).padStart(12, "0")}`,
    phoneE164: phone,
    createdAt: daysAgo(100 - seq),
    consentStatus: "GRANTED",
    consentPhoneE164: phone,
    ...over,
  };
}
const ctx = (over: Partial<ReachContext> = {}): ReachContext => ({ excludedPhones: new Set(), sendsByPhone: new Map(), now: NOW, ...over });

describe("exclusionReasonOf: precedencia (un motivo por perfil)", () => {
  it("sin consentimiento gana sobre teléfono inválido, exclusión y frecuencia", () => {
    const m = member({ consentStatus: "WITHDRAWN", consentPhoneE164: null, phoneE164: null });
    expect(exclusionReasonOf(m, ctx())).toBe("NO_CONSENT");
    expect(exclusionReasonOf(member({ consentStatus: "NONE", consentPhoneE164: null }), ctx())).toBe("NO_CONSENT");
  });

  it("teléfono inválido: sin teléfono, no E.164 o distinto del consentido (antes que la lista no contactar)", () => {
    expect(exclusionReasonOf(member({ phoneE164: null, consentPhoneE164: "+50688881111" }), ctx())).toBe("INVALID_PHONE");
    expect(exclusionReasonOf(member({ phoneE164: "8888-1111", consentPhoneE164: "8888-1111" }), ctx())).toBe("INVALID_PHONE");
    const changed = member({ phoneE164: "+50688882222", consentPhoneE164: "+50688883333" });
    expect(exclusionReasonOf(changed, ctx({ excludedPhones: new Set(["+50688882222"]) }))).toBe("INVALID_PHONE");
  });

  it("número en la lista no contactar antes que el límite de frecuencia", () => {
    const m = member();
    const c = ctx({ excludedPhones: new Set([m.phoneE164!]), sendsByPhone: new Map([[m.phoneE164!, [daysAgo(1)]]]) });
    expect(exclusionReasonOf(m, c)).toBe("EXCLUDED");
  });

  it("límite de frecuencia cuando todo lo demás está bien", () => {
    const m = member();
    expect(exclusionReasonOf(m, ctx({ sendsByPhone: new Map([[m.phoneE164!, [daysAgo(2)]]]) }))).toBe("FREQUENCY_LIMIT");
    expect(exclusionReasonOf(m, ctx())).toBeNull();
  });
});

describe("computeReach", () => {
  it("CA-PRO-03: 10 del segmento, 4 con consentimiento (1 excluido, 1 con teléfono inválido) → 2 contactables y 8 excluidos", () => {
    const consented = [member(), member(), member(), member({ phoneE164: null })];
    const others = Array.from({ length: 6 }, () => member({ consentStatus: "NONE", consentPhoneE164: null }));
    const r = computeReach([...consented, ...others], ctx({ excludedPhones: new Set([consented[2]!.phoneE164!]) }));
    expect(r.segment).toBe(10);
    expect(r.contactables).toBe(2);
    expect(r.excluded).toEqual({ NO_CONSENT: 6, INVALID_PHONE: 1, EXCLUDED: 1, FREQUENCY_LIMIT: 0, DUPLICATE_PHONE: 0 });
    expect(r.contactables + EXCLUSION_REASONS.reduce((n, k) => n + r.excluded[k], 0)).toBe(r.segment);
  });

  it("PRO-RN-26: dos perfiles contactables con el mismo número cuentan una vez; gana el más reciente", () => {
    const older = member({ phoneE164: "+50677770000", consentPhoneE164: "+50677770000", createdAt: daysAgo(50) });
    const newer = member({ phoneE164: "+50677770000", consentPhoneE164: "+50677770000", createdAt: daysAgo(5) });
    const r = computeReach([older, newer], ctx());
    expect(r.contactables).toBe(1);
    expect(r.contactableProfileIds).toEqual([newer.profileId]);
    expect(r.excluded.DUPLICATE_PHONE).toBe(1);
  });

  it("la deduplicación solo compite entre contactables: si el más reciente no tiene consentimiento, el otro sí cuenta", () => {
    const older = member({ phoneE164: "+50677771111", consentPhoneE164: "+50677771111", createdAt: daysAgo(50) });
    const newer = member({ phoneE164: "+50677771111", consentStatus: "WITHDRAWN", consentPhoneE164: null, createdAt: daysAgo(5) });
    const r = computeReach([older, newer], ctx());
    expect(r.contactableProfileIds).toEqual([older.profileId]);
    expect(r.excluded).toMatchObject({ NO_CONSENT: 1, DUPLICATE_PHONE: 0 });
  });

  it("N-3: dentro de NO_CONSENT distingue las bajas (WITHDRAWN) de quienes nunca aceptaron, sin cambiar la suma", () => {
    const r = computeReach(
      [member({ consentStatus: "WITHDRAWN", consentPhoneE164: null }), member({ consentStatus: "NONE", consentPhoneE164: null }), member({ consentStatus: "NONE", consentPhoneE164: null }), member()],
      ctx(),
    );
    expect(r.excluded.NO_CONSENT).toBe(3);
    expect(r.noConsentWithdrawn).toBe(1);
    expect(r.contactables + EXCLUSION_REASONS.reduce((n, k) => n + r.excluded[k], 0)).toBe(r.segment);
  });

  it("segmento vacío", () => {
    expect(computeReach([], ctx())).toMatchObject({ segment: 0, contactables: 0, contactableProfileIds: [] });
  });
});

describe("firstName (vista previa con datos mínimos)", () => {
  it("toma el primer nombre, sin caracteres de control y con máximo 40 caracteres", () => {
    expect(firstName("  Ana María Pérez ")).toBe("Ana");
    expect(firstName("Jo\u0000sé López")).toBe("José");
    expect(firstName("x".repeat(60))).toHaveLength(40);
  });
});
