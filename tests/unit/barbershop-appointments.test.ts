import { describe, expect, it } from "vitest";
import {
  BOOKING_WINDOW_DAYS,
  COMPLETE_EARLY_MINUTES,
  NO_SHOW_GRACE_MINUTES,
  SLOT_BLOCKING_STATUSES,
  VOID_ATTENDANCE_HOURS,
  bookingWindowProblem,
  canReschedule,
  canTransition,
  canVoidAttendance,
  completableFrom,
  isActiveAppointment,
  noShowFrom,
  statusAfterReschedule,
  transitionProblem,
  walkInStart,
} from "@/server/modules/barbershop/appointments";
import { isWithinShifts, weekdayOf, zonedTimeToUtc, type Shift } from "@/server/modules/barbershop/scheduling";
import type { AppointmentStatus } from "@/generated/prisma/enums";

const ALL: AppointmentStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"];

describe("transiciones de citas", () => {
  it("matriz del PO: confirmar, completar, cancelar y no asistió; desde NO_SHOW solo completar", () => {
    const allowed = ALL.flatMap((from) => ALL.filter((to) => canTransition(from, to)).map((to) => `${from}->${to}`));
    expect(allowed.sort()).toEqual([
      "CONFIRMED->CANCELLED",
      "CONFIRMED->COMPLETED",
      "CONFIRMED->NO_SHOW",
      "NO_SHOW->COMPLETED",
      "PENDING->CANCELLED",
      "PENDING->COMPLETED",
      "PENDING->CONFIRMED",
      "PENDING->NO_SHOW",
    ]);
  });

  it("solo las activas se reprograman; ocupan horario también las atendidas y las ausencias", () => {
    expect(ALL.filter(isActiveAppointment)).toEqual(["PENDING", "CONFIRMED"]);
    expect(ALL.filter(canReschedule)).toEqual(["PENDING", "CONFIRMED"]);
    expect(statusAfterReschedule()).toBe("PENDING");
    expect([...SLOT_BLOCKING_STATUSES].sort()).toEqual(["COMPLETED", "CONFIRMED", "NO_SHOW", "PENDING"]);
  });
});

describe("ventanas de tiempo de las transiciones (Costa Rica, UTC−6)", () => {
  const timeZone = "America/Costa_Rica";
  const startsAt = zonedTimeToUtc("2026-12-16", 15 * 60, timeZone); // 15:00 local
  const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, timeZone);
  const p = (from: AppointmentStatus, to: AppointmentStatus, now: Date) => transitionProblem(from, to, { startsAt, now, timeZone });

  it("completar: desde 30 min antes del inicio y hasta el fin de ese día local", () => {
    for (const from of ["PENDING", "CONFIRMED"] as const) {
      expect(p(from, "COMPLETED", at("2026-12-16", 14, 29))).toBe("TOO_EARLY");
      expect(p(from, "COMPLETED", at("2026-12-16", 14, 30))).toBeNull();
      expect(p(from, "COMPLETED", at("2026-12-16", 23, 59))).toBeNull();
      expect(p(from, "COMPLETED", at("2026-12-17", 0, 0))).toBe("TOO_LATE");
    }
  });

  it("no asistió: desde el inicio + 15 min (CA-CIT-04), sin límite posterior", () => {
    expect(p("PENDING", "NO_SHOW", at("2026-12-16", 15, 5))).toBe("TOO_EARLY");
    expect(p("PENDING", "NO_SHOW", at("2026-12-16", 15, 14))).toBe("TOO_EARLY");
    expect(p("CONFIRMED", "NO_SHOW", at("2026-12-16", 15, 15))).toBeNull();
    expect(p("PENDING", "NO_SHOW", at("2026-12-16", 15, 16))).toBeNull();
    expect(p("PENDING", "NO_SHOW", at("2026-12-20", 9))).toBeNull();
  });

  it("no asistió → completar solo el mismo día de negocio (CA-CIT-05)", () => {
    expect(p("NO_SHOW", "COMPLETED", at("2026-12-16", 18))).toBeNull();
    expect(p("NO_SHOW", "COMPLETED", at("2026-12-16", 23, 59))).toBeNull();
    expect(p("NO_SHOW", "COMPLETED", at("2026-12-17", 0, 1))).toBe("TOO_LATE");
  });

  it("el día es el local, no el de UTC: a las 19:00 locales ya es mañana en UTC", () => {
    const late = at("2026-12-16", 19);
    expect(late.toISOString().slice(0, 10)).toBe("2026-12-17");
    expect(p("PENDING", "COMPLETED", late)).toBeNull();
  });

  it("estados finales y transiciones no listadas: NOT_ALLOWED aunque la hora encaje", () => {
    const now = at("2026-12-16", 15, 30);
    expect(p("COMPLETED", "CANCELLED", now)).toBe("NOT_ALLOWED");
    expect(p("COMPLETED", "NO_SHOW", now)).toBe("NOT_ALLOWED");
    expect(p("CANCELLED", "COMPLETED", now)).toBe("NOT_ALLOWED");
    expect(p("NO_SHOW", "CANCELLED", now)).toBe("NOT_ALLOWED");
    expect(p("NO_SHOW", "CONFIRMED", now)).toBe("NOT_ALLOWED");
    expect(p("CONFIRMED", "PENDING", now)).toBe("NOT_ALLOWED");
    // Confirmar y cancelar no tienen ventana.
    expect(p("PENDING", "CONFIRMED", at("2026-12-01", 8))).toBeNull();
    expect(p("CONFIRMED", "CANCELLED", at("2026-12-20", 8))).toBeNull();
  });

  it("horas de referencia para la agenda", () => {
    expect(completableFrom(startsAt).getTime()).toBe(startsAt.getTime() - COMPLETE_EARLY_MINUTES * 60_000);
    expect(noShowFrom(startsAt).getTime()).toBe(startsAt.getTime() + NO_SHOW_GRACE_MINUTES * 60_000);
  });
});

describe("anular asistencia y llegada sin cita", () => {
  const completedAt = new Date("2026-12-16T21:00:00Z");
  const base = { status: "COMPLETED" as AppointmentStatus, completedAt, attendanceVoidedAt: null };

  it("se anula una sola vez, solo si está atendida y dentro de 24 h", () => {
    expect(canVoidAttendance(base, new Date(completedAt.getTime() + VOID_ATTENDANCE_HOURS * 3_600_000))).toBe(true);
    expect(canVoidAttendance(base, new Date(completedAt.getTime() + VOID_ATTENDANCE_HOURS * 3_600_000 + 1))).toBe(false);
    expect(canVoidAttendance({ ...base, attendanceVoidedAt: completedAt }, completedAt)).toBe(false);
    expect(canVoidAttendance({ ...base, status: "NO_SHOW", completedAt: null }, completedAt)).toBe(false);
  });

  it("la llegada sin cita empieza ahora, redondeada hacia abajo a 5 min", () => {
    expect(walkInStart(new Date("2026-12-16T21:07:59.999Z")).toISOString()).toBe("2026-12-16T21:05:00.000Z");
    expect(walkInStart(new Date("2026-12-16T21:10:00.000Z")).toISOString()).toBe("2026-12-16T21:10:00.000Z");
  });
});

describe("ventana de reserva", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const plus = (ms: number) => new Date(now.getTime() + ms);

  it("rechaza el pasado y más allá de 60 días; acepta los extremos", () => {
    expect(BOOKING_WINDOW_DAYS).toBe(60);
    expect(bookingWindowProblem(plus(-1), now)).toBe("PAST");
    expect(bookingWindowProblem(now, now)).toBeNull();
    expect(bookingWindowProblem(plus(60 * 86_400_000), now)).toBeNull();
    expect(bookingWindowProblem(plus(60 * 86_400_000 + 1), now)).toBe("TOO_FAR");
    expect(bookingWindowProblem(plus(2 * 86_400_000), now, 1)).toBe("TOO_FAR");
  });
});

describe("isWithinShifts", () => {
  const CR = "America/Costa_Rica";
  const date = "2026-12-16";
  const wd = weekdayOf(date);
  const at = (h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, CR);
  const shifts: Shift[] = [
    { weekday: wd, startMinute: 8 * 60, endMinute: 12 * 60 },
    { weekday: wd, startMinute: 12 * 60, endMinute: 14 * 60 }, // contiguo: se une
    { weekday: wd, startMinute: 15 * 60, endMinute: 18 * 60 },
    { weekday: (wd + 1) % 7, startMinute: 0, endMinute: 24 * 60 - 5 },
  ];

  it("contiene la cita dentro de un turno (también cruzando turnos contiguos)", () => {
    expect(isWithinShifts({ start: at(8), end: at(8, 30) }, shifts, CR)).toBe(true);
    expect(isWithinShifts({ start: at(11, 45), end: at(12, 15) }, shifts, CR)).toBe(true);
    expect(isWithinShifts({ start: at(17, 30), end: at(18) }, shifts, CR)).toBe(true);
  });

  it("rechaza lo que se sale del turno, cae en el descanso o en un día sin turno", () => {
    expect(isWithinShifts({ start: at(7, 45), end: at(8, 15) }, shifts, CR)).toBe(false);
    expect(isWithinShifts({ start: at(13, 45), end: at(15, 15) }, shifts, CR)).toBe(false);
    expect(isWithinShifts({ start: at(17, 45), end: at(18, 15) }, shifts, CR)).toBe(false);
    expect(isWithinShifts({ start: at(10), end: at(10, 30) }, [], CR)).toBe(false);
  });
});
