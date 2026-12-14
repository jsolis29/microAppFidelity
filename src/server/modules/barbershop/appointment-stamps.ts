/**
 * Reglas puras (sin E/S) del sello al completar una cita (INC-05).
 * El servicio (`appointment-stamp-service.ts`) las aplica con la cita bloqueada (FOR UPDATE).
 */
import type { AppointmentStampMode, AppointmentStatus } from "@/generated/prisma/enums";
import { STAMP_DENIAL_MESSAGE, type StampDenial } from "@/server/modules/loyalty/domain";
import { todayIn, utcToZoned } from "./scheduling";

export const DEFAULT_APPOINTMENT_STAMP_MODE: AppointmentStampMode = "OFFER";

/**
 * Clave de idempotencia del sello de una cita: `appt_` + el UUID sin guiones (37 caracteres, cumple
 * `^[A-Za-z0-9_-]{16,80}$`). Es determinista, así que la unicidad (business_id, idempotency_key) de
 * stamp_transactions garantiza un sello por cita para siempre, aun con dos clics o dos dispositivos.
 */
export function appointmentStampKey(appointmentId: string): string {
  return `appt_${appointmentId.replace(/-/g, "").toLowerCase()}`;
}

/** Motivos propios del sello por cita, además de las negaciones del programa (`StampDenial`). */
export type AppointmentStampProblem =
  | StampDenial
  | "NO_PROGRAM"
  | "PROGRAM_AMBIGUOUS"
  | "NO_CARD"
  | "MAX_CARDS"
  | "GUEST"
  | "CUSTOMER_DELETED"
  | "OUT_OF_DAY";

/** Motivos que no se arreglan reintentando: se guardan como NOT_APPLICABLE. */
const NOT_APPLICABLE: ReadonlySet<AppointmentStampProblem> = new Set(["GUEST", "CUSTOMER_DELETED", "OUT_OF_DAY"]);

export function isNotApplicable(problem: AppointmentStampProblem): boolean {
  return NOT_APPLICABLE.has(problem);
}

export const APPOINTMENT_STAMP_PROBLEM_MESSAGE: Record<AppointmentStampProblem, string> = {
  ...STAMP_DENIAL_MESSAGE,
  NO_PROGRAM: "No hay un programa activo para los sellos de citas.",
  PROGRAM_AMBIGUOUS: "Hay varios programas activos: elige en Barbería cuál recibe los sellos de citas.",
  NO_CARD: "El cliente no tiene tarjeta en el programa de citas.",
  MAX_CARDS: "El programa alcanzó el límite de tarjetas.",
  GUEST: "Cliente sin registro: no tiene tarjeta.",
  CUSTOMER_DELETED: "El cliente solicitó la eliminación de sus datos.",
  OUT_OF_DAY: "El sello de una cita solo se puede dar el mismo día de la cita.",
};

/**
 * B-1 (revisión PO INC-05): el sello de una cita (AUTO, "Dar sello" o reintento) solo se da el día local
 * del negocio en que empezó la cita. Así un reintento al día siguiente no se salta el máximo diario del
 * día de la visita (una visita = un día).
 */
export function isAppointmentStampDay(startsAt: Date, now: Date, timeZone: string): boolean {
  return utcToZoned(startsAt, timeZone).date === todayIn(timeZone, now);
}

/** Mensaje para un motivo guardado (texto libre en la base; uno desconocido se muestra genérico). */
export function appointmentStampProblemMessage(code: string | null | undefined): string {
  if (code && code in APPOINTMENT_STAMP_PROBLEM_MESSAGE) return APPOINTMENT_STAMP_PROBLEM_MESSAGE[code as AppointmentStampProblem];
  return "No se pudo dar el sello.";
}

export type AttendanceStampAction = "STAMP" | "OFFER" | "NOTHING";

/**
 * Qué hacer al registrar una asistencia según el modo del negocio. Los invitados y las anulaciones se
 * resuelven después (ver `stampBlocker`). Sin permiso para sellar, AUTO se degrada a OFFER (otro miembro
 * del equipo podrá dar el sello con un toque).
 */
export function attendanceStampAction(mode: AppointmentStampMode, canStamp: boolean): AttendanceStampAction {
  if (mode === "OFF") return "NOTHING";
  if (mode === "AUTO" && canStamp) return "STAMP";
  return "OFFER";
}

/**
 * ¿Por qué esta cita no admite sello? null = sí lo admite.
 * Solo una cita atendida (COMPLETED), sin asistencia anulada y con cliente registrado.
 */
export function stampBlocker(a: {
  status: AppointmentStatus;
  attendanceVoidedAt: Date | null;
  profileId: string | null;
}): "NOT_COMPLETED" | "VOIDED" | "GUEST" | null {
  if (a.status !== "COMPLETED") return "NOT_COMPLETED";
  if (a.attendanceVoidedAt) return "VOIDED";
  if (!a.profileId) return "GUEST";
  return null;
}

/**
 * Programa que recibe los sellos de citas: el configurado; si no hay, el único programa ACTIVO.
 * Con varios activos y ninguno elegido no se adivina (PROGRAM_AMBIGUOUS).
 */
export function pickAppointmentProgram(
  configuredProgramId: string | null | undefined,
  activeProgramIds: readonly string[],
): { programId: string } | { problem: "NO_PROGRAM" | "PROGRAM_AMBIGUOUS" } {
  if (configuredProgramId) return { programId: configuredProgramId };
  if (activeProgramIds.length === 1) return { programId: activeProgramIds[0]! };
  return { problem: activeProgramIds.length === 0 ? "NO_PROGRAM" : "PROGRAM_AMBIGUOUS" };
}

/** ¿Mostrar el botón "Dar sello"? Solo si el modo no es OFF y el sello aún no se dio (o se negó). */
export function canOfferStamp(
  mode: AppointmentStampMode,
  a: { status: AppointmentStatus; attendanceVoidedAt: Date | null; profileId: string | null; stampStatus: string },
  isStampDay: boolean = true,
): boolean {
  if (mode === "OFF" || !isStampDay) return false;
  if (stampBlocker(a) !== null) return false;
  return a.stampStatus === "NONE" || a.stampStatus === "DENIED";
}

/** El sello quedó pendiente (sin dar o negado) pero ya pasó el día de la cita: se muestra el motivo, sin botón. */
export function stampWindowClosed(
  mode: AppointmentStampMode,
  a: { status: AppointmentStatus; attendanceVoidedAt: Date | null; profileId: string | null; stampStatus: string },
  isStampDay: boolean,
): boolean {
  return !isStampDay && canOfferStamp(mode, a, true);
}
