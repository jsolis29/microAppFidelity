import { describe, expect, it } from "vitest";
import {
  addDays,
  applyStamp,
  evaluateStamp,
  isCardExpired,
  programAvailability,
  validateAdjustment,
  type CardSnapshot,
  type ProgramRules,
} from "@/server/modules/loyalty/domain";

const now = new Date("2026-12-09T12:00:00Z");
const program: ProgramRules = {
  status: "ACTIVE",
  startsAt: new Date("2026-01-01T00:00:00Z"),
  endsAt: null,
  stampsRequired: 5,
  maxStampsPerDay: null,
  cardExpiryDays: null,
  rewardExpiryDays: null,
};
const card: CardSnapshot = { status: "ACTIVE", stampCount: 2, lastStampAt: null, expiresAt: null };
const ok = { now, cooldownSeconds: 0, stampsToday: 0, hasAvailableReward: false };

describe("evaluateStamp", () => {
  it("permite el sello en el caso normal", () => {
    expect(evaluateStamp(card, program, ok)).toBeNull();
  });

  it("rechaza tarjetas vencidas, por estado o por fecha", () => {
    expect(evaluateStamp({ ...card, status: "EXPIRED" }, program, ok)).toBe("CARD_EXPIRED");
    expect(evaluateStamp({ ...card, expiresAt: now }, program, ok)).toBe("CARD_EXPIRED");
  });

  it("rechaza tarjetas no activas", () => {
    expect(evaluateStamp({ ...card, status: "COMPLETED" }, program, ok)).toBe("CARD_NOT_ACTIVE");
  });

  it("respeta el estado y las fechas del programa", () => {
    expect(evaluateStamp(card, { ...program, status: "INACTIVE" }, ok)).toBe("PROGRAM_INACTIVE");
    expect(evaluateStamp(card, { ...program, startsAt: new Date(now.getTime() + 1) }, ok)).toBe("PROGRAM_NOT_STARTED");
    expect(evaluateStamp(card, { ...program, endsAt: now }, ok)).toBe("PROGRAM_ENDED");
  });

  it("no suma sellos con una recompensa pendiente o la tarjeta llena", () => {
    expect(evaluateStamp(card, program, { ...ok, hasAvailableReward: true })).toBe("REWARD_PENDING");
    expect(evaluateStamp({ ...card, stampCount: 5 }, program, ok)).toBe("REWARD_PENDING");
  });

  it("aplica el tiempo mínimo entre sellos solo dentro de la ventana", () => {
    const recent = { ...card, lastStampAt: new Date(now.getTime() - 59_000) };
    expect(evaluateStamp(recent, program, { ...ok, cooldownSeconds: 60 })).toBe("COOLDOWN");
    const old = { ...card, lastStampAt: new Date(now.getTime() - 60_000) };
    expect(evaluateStamp(old, program, { ...ok, cooldownSeconds: 60 })).toBeNull();
    expect(evaluateStamp(recent, program, ok)).toBeNull(); // cooldown 0 = desactivado
  });

  it("aplica el máximo diario", () => {
    const p = { ...program, maxStampsPerDay: 2 };
    expect(evaluateStamp(card, p, { ...ok, stampsToday: 1 })).toBeNull();
    expect(evaluateStamp(card, p, { ...ok, stampsToday: 2 })).toBe("DAILY_LIMIT");
  });
});

describe("reglas auxiliares", () => {
  it("programAvailability: endsAt es exclusivo", () => {
    expect(programAvailability({ ...program, endsAt: new Date(now.getTime() + 1) }, now)).toBeNull();
    expect(programAvailability({ ...program, endsAt: now }, now)).toBe("PROGRAM_ENDED");
  });

  it("isCardExpired solo considera tarjetas activas con fecha de vencimiento", () => {
    expect(isCardExpired({ status: "ACTIVE", expiresAt: null }, now)).toBe(false);
    expect(isCardExpired({ status: "ACTIVE", expiresAt: new Date(now.getTime() - 1) }, now)).toBe(true);
    expect(isCardExpired({ status: "COMPLETED", expiresAt: new Date(0) }, now)).toBe(false);
  });

  it("applyStamp marca la tarjeta como completa al llegar al requerido", () => {
    expect(applyStamp(3, 5)).toEqual({ stampCount: 4, completes: false });
    expect(applyStamp(4, 5)).toEqual({ stampCount: 5, completes: true });
  });

  it("validateAdjustment mantiene el saldo en [0, requerido] con enteros distintos de cero", () => {
    expect(validateAdjustment(2, 3, 5)).toBeNull();
    expect(validateAdjustment(2, -2, 5)).toBeNull();
    expect(validateAdjustment(2, 0, 5)).not.toBeNull();
    expect(validateAdjustment(2, 1.5, 5)).not.toBeNull();
    expect(validateAdjustment(2, -3, 5)).toMatch(/negativo/);
    expect(validateAdjustment(2, 4, 5)).toMatch(/superar 5/);
  });

  it("addDays: null significa sin vencimiento", () => {
    expect(addDays(now, null)).toBeNull();
    expect(addDays(now, 2)?.toISOString()).toBe("2026-12-11T12:00:00.000Z");
  });
});
