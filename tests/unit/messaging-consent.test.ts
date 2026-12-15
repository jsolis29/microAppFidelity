import { describe, expect, it } from "vitest";
import { currentConsent, isWhatsAppContactable, whatsAppContactability, type ConsentRecordLike } from "@/server/modules/messaging/consent-domain";

const T0 = new Date("2026-12-01T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const PHONE = "+50688881234";

const rec = (over: Partial<ConsentRecordLike> & Pick<ConsentRecordLike, "channel" | "action">, min = 0): ConsentRecordLike => ({
  phoneE164: over.channel === "WHATSAPP" && over.action === "GRANTED" ? PHONE : null,
  createdAt: at(min),
  ...over,
});

describe("currentConsent", () => {
  it("sin registros = NONE (no consentido)", () => {
    expect(currentConsent([], "WHATSAPP")).toEqual({ status: "NONE", phoneE164: null, since: null });
  });

  it("gana el último registro del canal, sin importar el orden del arreglo", () => {
    const records = [
      rec({ channel: "WHATSAPP", action: "WITHDRAWN" }, 10),
      rec({ channel: "WHATSAPP", action: "GRANTED" }, 0),
      rec({ channel: "WHATSAPP", action: "GRANTED", phoneE164: "+50677776666" }, 20),
    ];
    expect(currentConsent(records, "WHATSAPP")).toEqual({ status: "GRANTED", phoneE164: "+50677776666", since: at(20) });
    expect(currentConsent(records.slice(0, 2), "WHATSAPP")).toEqual({ status: "WITHDRAWN", phoneE164: null, since: at(10) });
  });

  it("los canales son independientes: GENERAL no es WhatsApp (D4)", () => {
    const records = [rec({ channel: "GENERAL", action: "GRANTED" }, 0)];
    expect(currentConsent(records, "GENERAL").status).toBe("GRANTED");
    expect(currentConsent(records, "WHATSAPP").status).toBe("NONE");
    const both = [...records, rec({ channel: "WHATSAPP", action: "GRANTED" }, 1), rec({ channel: "GENERAL", action: "WITHDRAWN" }, 2)];
    expect(currentConsent(both, "GENERAL").status).toBe("WITHDRAWN");
    expect(currentConsent(both, "WHATSAPP").status).toBe("GRANTED");
  });

  it("a igual fecha (misma transacción) desempata el orden de inserción (seq)", () => {
    const withdrawn = rec({ channel: "WHATSAPP", action: "WITHDRAWN", seq: 7n }, 5);
    const granted = rec({ channel: "WHATSAPP", action: "GRANTED", seq: 8n }, 5);
    expect(currentConsent([granted, withdrawn], "WHATSAPP").status).toBe("GRANTED");
    expect(currentConsent([{ ...granted, seq: 6 }, withdrawn], "WHATSAPP").status).toBe("WITHDRAWN");
  });
});

describe("isWhatsAppContactable", () => {
  const profile = { phoneE164: PHONE, anonymizedAt: null };
  const granted = [rec({ channel: "WHATSAPP", action: "GRANTED" })];

  it("consentimiento vigente al mismo número → contactable", () => {
    expect(isWhatsAppContactable(profile, granted)).toBe(true);
    expect(whatsAppContactability(profile, granted)).toEqual({ ok: true, phoneE164: PHONE });
  });

  it("sin consentimiento, o solo con el opt-in GENERAL → no", () => {
    expect(whatsAppContactability(profile, [])).toEqual({ ok: false, reason: "NO_CONSENT" });
    expect(whatsAppContactability(profile, [rec({ channel: "GENERAL", action: "GRANTED" })])).toEqual({ ok: false, reason: "NO_CONSENT" });
  });

  it("retirado → no, aunque antes hubiera alta", () => {
    const records = [...granted, rec({ channel: "WHATSAPP", action: "WITHDRAWN" }, 1)];
    expect(whatsAppContactability(profile, records)).toEqual({ ok: false, reason: "NO_CONSENT" });
  });

  it("teléfono cambiado después del consentimiento → no, hasta un nuevo consentimiento (PRO-RN-24)", () => {
    const moved = { phoneE164: "+50677776666", anonymizedAt: null };
    expect(whatsAppContactability(moved, granted)).toEqual({ ok: false, reason: "PHONE_CHANGED" });
    const regranted = [...granted, rec({ channel: "WHATSAPP", action: "GRANTED", phoneE164: "+50677776666" }, 3)];
    expect(isWhatsAppContactable(moved, regranted)).toBe(true);
  });

  it("sin teléfono válido → no", () => {
    expect(whatsAppContactability({ phoneE164: null, anonymizedAt: null }, granted)).toEqual({ ok: false, reason: "NO_PHONE" });
  });

  it("perfil anonimizado → nunca", () => {
    expect(whatsAppContactability({ phoneE164: PHONE, anonymizedAt: at(9) }, granted)).toEqual({ ok: false, reason: "ANONYMIZED" });
  });
});
