import { describe, expect, it } from "vitest";
import {
  appointmentStampKey,
  appointmentStampProblemMessage,
  attendanceStampAction,
  canOfferStamp,
  isAppointmentStampDay,
  isNotApplicable,
  pickAppointmentProgram,
  stampBlocker,
  stampWindowClosed,
} from "@/server/modules/barbershop/appointment-stamps";

const ID = "0193b2a4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";
const completed = { status: "COMPLETED" as const, attendanceVoidedAt: null, profileId: "p1" };

describe("appointmentStampKey", () => {
  it("appt_ + UUID sin guiones: determinista y válida para la idempotencia", () => {
    const k = appointmentStampKey(ID);
    expect(k).toBe("appt_0193b2a45c6d7e8f9a0b1c2d3e4f5a6b");
    expect(k).toHaveLength(37);
    expect(k).toMatch(/^[A-Za-z0-9_-]{16,80}$/);
    expect(appointmentStampKey(ID.toUpperCase())).toBe(k);
  });
});

describe("attendanceStampAction", () => {
  it("OFF nada; OFFER ofrece; AUTO sella si puede, si no ofrece", () => {
    expect(attendanceStampAction("OFF", true)).toBe("NOTHING");
    expect(attendanceStampAction("OFFER", true)).toBe("OFFER");
    expect(attendanceStampAction("AUTO", true)).toBe("STAMP");
    expect(attendanceStampAction("AUTO", false)).toBe("OFFER");
  });
});

describe("stampBlocker", () => {
  it("solo citas atendidas, no anuladas y con cliente registrado", () => {
    expect(stampBlocker(completed)).toBeNull();
    expect(stampBlocker({ ...completed, status: "NO_SHOW" })).toBe("NOT_COMPLETED");
    expect(stampBlocker({ ...completed, status: "CANCELLED" })).toBe("NOT_COMPLETED");
    expect(stampBlocker({ ...completed, status: "PENDING" })).toBe("NOT_COMPLETED");
    expect(stampBlocker({ ...completed, attendanceVoidedAt: new Date() })).toBe("VOIDED");
    expect(stampBlocker({ ...completed, profileId: null })).toBe("GUEST");
  });
});

describe("pickAppointmentProgram", () => {
  it("el configurado manda; si no, el único activo; varios o ninguno, problema", () => {
    expect(pickAppointmentProgram("cfg", ["a", "b"])).toEqual({ programId: "cfg" });
    expect(pickAppointmentProgram(null, ["a"])).toEqual({ programId: "a" });
    expect(pickAppointmentProgram(null, [])).toEqual({ problem: "NO_PROGRAM" });
    expect(pickAppointmentProgram(undefined, ["a", "b"])).toEqual({ problem: "PROGRAM_AMBIGUOUS" });
  });
});

describe("canOfferStamp", () => {
  it("botón 'Dar sello' si el modo no es OFF y no se ha dado (o se negó)", () => {
    expect(canOfferStamp("OFFER", { ...completed, stampStatus: "NONE" })).toBe(true);
    expect(canOfferStamp("AUTO", { ...completed, stampStatus: "DENIED" })).toBe(true);
    expect(canOfferStamp("OFFER", { ...completed, stampStatus: "GRANTED" })).toBe(false);
    expect(canOfferStamp("OFFER", { ...completed, stampStatus: "NOT_APPLICABLE" })).toBe(false);
    expect(canOfferStamp("OFF", { ...completed, stampStatus: "NONE" })).toBe(false);
    expect(canOfferStamp("OFFER", { ...completed, profileId: null, stampStatus: "NONE" })).toBe(false);
    expect(canOfferStamp("OFFER", { ...completed, attendanceVoidedAt: new Date(), stampStatus: "NONE" })).toBe(false);
  });
});

describe("motivos", () => {
  it("invitado y cliente eliminado no se reintentan; las negaciones del programa sí", () => {
    expect(isNotApplicable("GUEST")).toBe(true);
    expect(isNotApplicable("CUSTOMER_DELETED")).toBe(true);
    expect(isNotApplicable("COOLDOWN")).toBe(false);
    expect(isNotApplicable("NO_CARD")).toBe(false);
  });

  it("mensaje para un código guardado; uno desconocido, genérico", () => {
    expect(appointmentStampProblemMessage("REWARD_PENDING")).toContain("canjea");
    expect(appointmentStampProblemMessage("NO_CARD")).toContain("tarjeta");
    expect(appointmentStampProblemMessage("XYZ")).toBe("No se pudo dar el sello.");
    expect(appointmentStampProblemMessage(null)).toBe("No se pudo dar el sello.");
  });
});

describe("isAppointmentStampDay (B-1)", () => {
  const CR = "America/Costa_Rica"; // UTC-6
  // Cita a las 23:30 del 14 (hora de Costa Rica) = 05:30 UTC del 15.
  const startsAt = new Date("2026-12-15T05:30:00Z");

  it("todo el día local de la cita, aunque en UTC ya sea otro día", () => {
    expect(isAppointmentStampDay(startsAt, new Date("2026-12-14T06:00:00Z"), CR)).toBe(true); // 00:00 del 14
    expect(isAppointmentStampDay(startsAt, new Date("2026-12-15T05:59:59Z"), CR)).toBe(true); // 23:59:59 del 14
  });

  it("antes o después del día local, no", () => {
    expect(isAppointmentStampDay(startsAt, new Date("2026-12-15T06:00:00Z"), CR)).toBe(false); // 00:00 del 15
    expect(isAppointmentStampDay(startsAt, new Date("2026-12-14T05:59:59Z"), CR)).toBe(false); // 23:59:59 del 13
  });

  it("depende de la zona del negocio", () => {
    const now = new Date("2026-12-15T07:00:00Z");
    expect(isAppointmentStampDay(startsAt, now, "UTC")).toBe(true);
    expect(isAppointmentStampDay(startsAt, now, CR)).toBe(false);
  });

  it("fuera del día no se ofrece 'Dar sello' y se explica el motivo", () => {
    const a = { ...completed, stampStatus: "DENIED" };
    expect(canOfferStamp("OFFER", a, false)).toBe(false);
    expect(stampWindowClosed("OFFER", a, false)).toBe(true);
    expect(stampWindowClosed("OFFER", a, true)).toBe(false);
    expect(stampWindowClosed("OFFER", { ...a, stampStatus: "GRANTED" }, false)).toBe(false);
    expect(stampWindowClosed("OFF", a, false)).toBe(false);
    expect(isNotApplicable("OUT_OF_DAY")).toBe(true);
  });
});
