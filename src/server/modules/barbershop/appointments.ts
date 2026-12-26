/**
 * Reglas puras de las citas (sin E/S).
 */
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { utcToZoned } from "./scheduling";

/** Ventana de reserva: desde ahora hasta 60 días adelante (CIT-RN-11). */
export const BOOKING_WINDOW_DAYS = 60;

/** Estados que ocupan el horario del barbero (coinciden con el WHERE de la EXCLUDE `appointments_no_overlap`). */
export const ACTIVE_APPOINTMENT_STATUSES = ["PENDING", "CONFIRMED"] as const satisfies readonly AppointmentStatus[];

export function isActiveAppointment(status: AppointmentStatus): boolean {
  return (ACTIVE_APPOINTMENT_STATUSES as readonly AppointmentStatus[]).includes(status);
}

/**
 * Estados que ocupan el horario del barbero al reservar (CIT-RN-07). Incluye COMPLETED (se puede
 * completar hasta 30 min antes: nadie debe reservar encima de una cita atendida) y NO_SHOW (el horario
 * no se libera solo; quien quiera usarlo registra una llegada sin cita). La EXCLUDE de la base solo
 * cubre PENDING/CONFIRMED: el resto lo garantiza el servicio con el barbero bloqueado (FOR UPDATE).
 */
export const SLOT_BLOCKING_STATUSES = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] as const satisfies readonly AppointmentStatus[];

/** Completar: desde 30 min antes del inicio (CIT-RN tabla de estados). */
export const COMPLETE_EARLY_MINUTES = 30;
/** "No asistió": desde el inicio + 15 min (D10, fijo y sin penalización en el MVP). */
export const NO_SHOW_GRACE_MINUTES = 15;
/** Anular una asistencia marcada por error: dentro de las 24 h siguientes (CIT-RN-15). */
export const VOID_ATTENDANCE_HOURS = 24;

/**
 * Matriz de transiciones (PO §estados). Reprogramar no es una transición: devuelve la cita a PENDING
 * (ver `canReschedule`). COMPLETED y CANCELLED son finales; una asistencia por error se **anula**
 * (CIT-RN-15) sin cambiar el estado.
 */
export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ["CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"],
  CONFIRMED: ["COMPLETED", "CANCELLED", "NO_SHOW"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: ["COMPLETED"],
};

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return APPOINTMENT_TRANSITIONS[from].includes(to);
}

export type TransitionProblem = "NOT_ALLOWED" | "TOO_EARLY" | "TOO_LATE";

/**
 * ¿Se puede pasar de `from` a `to` ahora? Además de la matriz, aplica las ventanas de tiempo:
 * - COMPLETED: desde inicio − 30 min y como mucho hasta el fin del día local (zona del negocio) del
 *   inicio. Desde NO_SHOW eso es justamente "solo el mismo día de negocio" (llegó tarde).
 * - NO_SHOW: desde inicio + 15 min.
 */
export function transitionProblem(
  from: AppointmentStatus,
  to: AppointmentStatus,
  at: { startsAt: Date; now: Date; timeZone: string },
): TransitionProblem | null {
  if (!canTransition(from, to)) return "NOT_ALLOWED";
  const start = at.startsAt.getTime();
  const now = at.now.getTime();
  if (to === "COMPLETED") {
    if (now < start - COMPLETE_EARLY_MINUTES * 60_000) return "TOO_EARLY";
    if (utcToZoned(at.now, at.timeZone).date > utcToZoned(at.startsAt, at.timeZone).date) return "TOO_LATE";
  }
  if (to === "NO_SHOW" && now < start + NO_SHOW_GRACE_MINUTES * 60_000) return "TOO_EARLY";
  return null;
}

/** Desde cuándo se puede completar / marcar "No asistió" (para mostrarlo en la agenda). */
export function completableFrom(startsAt: Date): Date {
  return new Date(startsAt.getTime() - COMPLETE_EARLY_MINUTES * 60_000);
}
export function noShowFrom(startsAt: Date): Date {
  return new Date(startsAt.getTime() + NO_SHOW_GRACE_MINUTES * 60_000);
}

/** Una asistencia (COMPLETED) se puede anular una sola vez y dentro de las 24 h desde que se registró. */
export function canVoidAttendance(a: { status: AppointmentStatus; completedAt: Date | null; attendanceVoidedAt: Date | null }, now: Date): boolean {
  if (a.status !== "COMPLETED" || !a.completedAt || a.attendanceVoidedAt) return false;
  return now.getTime() - a.completedAt.getTime() <= VOID_ATTENDANCE_HOURS * 3_600_000;
}

/** Inicio de una llegada sin cita: ahora, redondeado hacia abajo a 5 min (la cita guarda minutos múltiplos de 5). */
export function walkInStart(now: Date): Date {
  const step = 5 * 60_000;
  return new Date(Math.floor(now.getTime() / step) * step);
}

/** Nombre guardado para una llegada sin cita cuando no se identifica al cliente (CIT-RN-17: cliente opcional). */
export const ANONYMOUS_WALK_IN_NAME = "Cliente sin cita";

/** Solo se reprograman o editan citas activas. */
export function canReschedule(status: AppointmentStatus): boolean {
  return isActiveAppointment(status);
}

export function statusAfterReschedule(): AppointmentStatus {
  return "PENDING";
}

/**
 * Ventana al reprogramar: la normal, salvo que la cita ya esté más lejos (una recurrente del mes 8). En ese caso se
 * puede mover hasta la misma cantidad de días después de su fecha actual.
 */
export function rescheduleWindowDays(currentStartsAt: Date, now: Date): number {
  const ahead = Math.ceil((currentStartsAt.getTime() - now.getTime()) / 86_400_000);
  return ahead > BOOKING_WINDOW_DAYS ? ahead + BOOKING_WINDOW_DAYS : BOOKING_WINDOW_DAYS;
}

export type BookingWindowProblem = "PAST" | "TOO_FAR";

/** ¿El inicio cae dentro de la ventana de reserva? */
export function bookingWindowProblem(startsAt: Date, now: Date, windowDays = BOOKING_WINDOW_DAYS): BookingWindowProblem | null {
  if (startsAt.getTime() < now.getTime()) return "PAST";
  if (startsAt.getTime() > now.getTime() + windowDays * 86_400_000) return "TOO_FAR";
  return null;
}
