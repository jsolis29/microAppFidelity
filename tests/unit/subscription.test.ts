import { describe, expect, it } from "vitest";
import {
  accessEndsAt,
  hasSubscriptionAccess,
  nextPaidUntil,
  shouldWarnTrial,
  subscriptionState,
  trialEndFrom,
} from "@/server/modules/businesses/subscription";

const NOW = new Date("2027-03-10T12:00:00.000Z");
const DAY = 86_400_000;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

describe("subscriptionState", () => {
  it("sin prueba ni pago: vencida, sin fecha de fin", () => {
    expect(subscriptionState({ trialEndsAt: null, paidUntil: null }, NOW)).toEqual({ status: "EXPIRED", endsAt: null, daysLeft: 0, everPaid: false });
    expect(hasSubscriptionAccess({ trialEndsAt: null, paidUntil: null }, NOW)).toBe(false);
  });

  it("en prueba: días restantes redondeados hacia arriba", () => {
    const s = subscriptionState({ trialEndsAt: at(2 * DAY + 1), paidUntil: null }, NOW);
    expect(s).toMatchObject({ status: "TRIAL", daysLeft: 3, everPaid: false });
  });

  it("exactamente en el fin: ya está vencida (now < fin es estricto)", () => {
    expect(subscriptionState({ trialEndsAt: NOW, paidUntil: null }, NOW).status).toBe("EXPIRED");
    expect(subscriptionState({ trialEndsAt: null, paidUntil: NOW }, NOW).status).toBe("EXPIRED");
    expect(hasSubscriptionAccess({ trialEndsAt: NOW, paidUntil: null }, NOW)).toBe(false);
  });

  it("un milisegundo antes del fin: todavía tiene acceso (1 día restante)", () => {
    expect(subscriptionState({ trialEndsAt: at(1), paidUntil: null }, NOW)).toMatchObject({ status: "TRIAL", daysLeft: 1 });
  });

  it("pagada: ACTIVE aunque la prueba siga vigente", () => {
    const s = subscriptionState({ trialEndsAt: at(5 * DAY), paidUntil: at(300 * DAY) }, NOW);
    expect(s).toMatchObject({ status: "ACTIVE", daysLeft: 300, everPaid: true });
    expect(s.endsAt).toEqual(at(300 * DAY));
  });

  it("pago vencido pero prueba extendida: vuelve a TRIAL con el fin de la prueba", () => {
    const s = subscriptionState({ trialEndsAt: at(4 * DAY), paidUntil: at(-DAY) }, NOW);
    expect(s).toMatchObject({ status: "TRIAL", daysLeft: 4, everPaid: true });
  });

  it("pago vencido: EXPIRED recordando que había pagado", () => {
    expect(subscriptionState({ trialEndsAt: at(-90 * DAY), paidUntil: at(-DAY) }, NOW)).toMatchObject({ status: "EXPIRED", daysLeft: 0, everPaid: true });
  });

  it("accessEndsAt toma la mayor de las dos fechas", () => {
    expect(accessEndsAt({ trialEndsAt: at(DAY), paidUntil: at(2 * DAY) })).toEqual(at(2 * DAY));
    expect(accessEndsAt({ trialEndsAt: at(3 * DAY), paidUntil: at(2 * DAY) })).toEqual(at(3 * DAY));
    expect(accessEndsAt({ trialEndsAt: at(DAY), paidUntil: null })).toEqual(at(DAY));
  });
});

describe("trialEndFrom", () => {
  it("suma los días configurados; 0 días = sin prueba (vence al crearse)", () => {
    expect(trialEndFrom(NOW, 30)).toEqual(at(30 * DAY));
    expect(subscriptionState({ trialEndsAt: trialEndFrom(NOW, 0), paidUntil: null }, NOW).status).toBe("EXPIRED");
  });
});

describe("nextPaidUntil", () => {
  it("sin pago previo: un año desde ahora", () => {
    expect(nextPaidUntil(null, NOW)).toEqual(new Date("2028-03-10T12:00:00.000Z"));
  });
  it("con pago vigente: un año desde el fin actual (no se pierde tiempo pagado)", () => {
    expect(nextPaidUntil(new Date("2027-06-01T00:00:00.000Z"), NOW)).toEqual(new Date("2028-06-01T00:00:00.000Z"));
  });
  it("con pago vencido: un año desde ahora", () => {
    expect(nextPaidUntil(new Date("2026-01-01T00:00:00.000Z"), NOW)).toEqual(new Date("2028-03-10T12:00:00.000Z"));
  });
});

describe("shouldWarnTrial", () => {
  it("avisa en prueba con 7 días o menos; no con 8 ni si está pagada o vencida", () => {
    expect(shouldWarnTrial(subscriptionState({ trialEndsAt: at(7 * DAY), paidUntil: null }, NOW))).toBe(true);
    expect(shouldWarnTrial(subscriptionState({ trialEndsAt: at(7 * DAY + 1), paidUntil: null }, NOW))).toBe(false);
    expect(shouldWarnTrial(subscriptionState({ trialEndsAt: at(DAY), paidUntil: at(100 * DAY) }, NOW))).toBe(false);
    expect(shouldWarnTrial(subscriptionState({ trialEndsAt: at(-DAY), paidUntil: null }, NOW))).toBe(false);
  });
});
