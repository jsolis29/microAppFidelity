import { describe, expect, it } from "vitest";
import {
  BOOKING_WINDOW_DAYS,
  bookingWindowProblem,
  canReschedule,
  canTransition,
  isActiveAppointment,
  statusAfterReschedule,
} from "@/server/modules/barbershop/appointments";
import { isWithinShifts, weekdayOf, zonedTimeToUtc, type Shift } from "@/server/modules/barbershop/scheduling";
import type { AppointmentStatus } from "@/generated/prisma/enums";

const ALL: AppointmentStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"];

describe("transiciones de citas", () => {
  it("solo PENDIENTE→CONFIRMADA y PENDIENTE/CONFIRMADA→CANCELADA", () => {
    const allowed = ALL.flatMap((from) => ALL.filter((to) => canTransition(from, to)).map((to) => `${from}->${to}`));
    expect(allowed.sort()).toEqual(["CONFIRMED->CANCELLED", "PENDING->CANCELLED", "PENDING->CONFIRMED"]);
  });

  it("solo las activas ocupan horario y se reprograman; reprogramar vuelve a PENDIENTE", () => {
    expect(ALL.filter(isActiveAppointment)).toEqual(["PENDING", "CONFIRMED"]);
    expect(ALL.filter(canReschedule)).toEqual(["PENDING", "CONFIRMED"]);
    expect(statusAfterReschedule()).toBe("PENDING");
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
