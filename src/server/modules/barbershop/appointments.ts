/**
 * Reglas puras de las citas (sin E/S).
 */
import type { AppointmentStatus } from "@/generated/prisma/enums";

/** Ventana de reserva: desde ahora hasta 60 días adelante (CIT-RN-11). */
export const BOOKING_WINDOW_DAYS = 60;

/** Estados que ocupan el horario del barbero (coinciden con el WHERE de la EXCLUDE `appointments_no_overlap`). */
export const ACTIVE_APPOINTMENT_STATUSES = ["PENDING", "CONFIRMED"] as const satisfies readonly AppointmentStatus[];

export function isActiveAppointment(status: AppointmentStatus): boolean {
  return (ACTIVE_APPOINTMENT_STATUSES as readonly AppointmentStatus[]).includes(status);
}

/**
 * Transiciones permitidas en INC-03. COMPLETED y NO_SHOW llegan en INC-04.
 * Reprogramar no es una transición: devuelve la cita a PENDING (ver `canReschedule`).
 */
export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return APPOINTMENT_TRANSITIONS[from].includes(to);
}

/** Solo se reprograman o editan citas activas. */
export function canReschedule(status: AppointmentStatus): boolean {
  return isActiveAppointment(status);
}

export function statusAfterReschedule(): AppointmentStatus {
  return "PENDING";
}

export type BookingWindowProblem = "PAST" | "TOO_FAR";

/** ¿El inicio cae dentro de la ventana de reserva? */
export function bookingWindowProblem(startsAt: Date, now: Date, windowDays = BOOKING_WINDOW_DAYS): BookingWindowProblem | null {
  if (startsAt.getTime() < now.getTime()) return "PAST";
  if (startsAt.getTime() > now.getTime() + windowDays * 86_400_000) return "TOO_FAR";
  return null;
}
