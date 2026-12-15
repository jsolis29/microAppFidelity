/**
 * Reglas puras de INC-14 (sin E/S):
 * - CIT-16 "Mis citas": barbero vinculado a una membresía del mismo negocio y el filtro por defecto de la agenda.
 * - CIT-17: vincular una visita atendida sin perfil (invitado o llegada sin cita) a un cliente registrado.
 */
import type { AppointmentStampStatus, AppointmentStatus, MembershipRole, MembershipStatus } from "@/generated/prisma/enums";

// ───────────────────────── CIT-16: "Mis citas" ─────────────────────────

/** Valor de `barbero` en la URL que pide "Todos" de forma explícita (para quien abre por defecto en "Mis citas"). */
export const ALL_PROFESSIONALS_TOKEN = "todos";

/** ¿La URL pide "Todos" explícitamente (`barbero=todos`)? */
export function wantsAllProfessionals(raw: string | string[] | undefined): boolean {
  const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return values.some((v) => v.trim().toLowerCase() === ALL_PROFESSIONALS_TOKEN);
}

/**
 * ¿La agenda abre en "Mis citas" para este usuario? Solo EMPLOYEE con un barbero vinculado y activo: el barbero que
 * inicia sesión quiere ver lo suyo. OWNER y MANAGER (aunque corten) abren en "Todos": organizan el negocio. Es un
 * filtro, no un permiso: "Todos" queda a un toque y la URL manda.
 */
export function defaultsToMyAppointments(role: MembershipRole | null | undefined, myProfessional: { id: string; active: boolean } | null): boolean {
  return role === "EMPLOYEE" && myProfessional !== null && myProfessional.active;
}

/**
 * Barberos que se piden a la agenda: los de la URL; si no hay ninguno y no se pidió "Todos", el barbero propio
 * cuando corresponde abrir en "Mis citas"; si no, ninguno (= todos).
 */
export function resolveAgendaProfessionals(input: {
  requested: readonly string[];
  explicitAll: boolean;
  myProfessionalId: string | null;
  defaultMine: boolean;
}): string[] {
  if (input.requested.length) return [...input.requested];
  if (!input.explicitAll && input.defaultMine && input.myProfessionalId) return [input.myProfessionalId];
  return [];
}

/** ¿El filtro actual es exactamente "Mis citas"? */
export function isMyAppointmentsFilter(selectedIds: readonly string[], myProfessionalId: string | null): boolean {
  return myProfessionalId !== null && selectedIds.length === 1 && selectedIds[0] === myProfessionalId;
}

/** Barberos de la URL para los enlaces: los elegidos; sin elegidos, "todos" explícito si quien mira abre en "Mis citas". */
export function agendaFilterParam(selectedIds: readonly string[], defaultMine: boolean): string[] {
  if (selectedIds.length) return [...selectedIds];
  return defaultMine ? [ALL_PROFESSIONALS_TOKEN] : [];
}

/** Solo se vincula un barbero a una membresía ACTIVA (del mismo negocio: eso lo garantiza la FK compuesta). */
export function professionalLinkProblem(membership: { status: MembershipStatus } | null): "NOT_FOUND" | "INACTIVE" | null {
  if (!membership) return "NOT_FOUND";
  if (membership.status !== "ACTIVE") return "INACTIVE";
  return null;
}

// ───────────────────────── CIT-17: vincular una visita a un perfil ─────────────────────────

/**
 * Ventana para vincular una visita a un cliente: 30 días desde el inicio de la visita (aprobada por el PO). Cubre el
 * caso común de que el invitado se registre en su segunda visita. Ojo: vincular SÍ cambia los segmentos y los
 * indicadores del día de la visita, aunque sea de un mes ya cerrado (la visita pasa de anónima a cliente; el total
 * de visitas no cambia). La ventana solo limita cuánto hacia atrás puede pasar eso.
 */
export const LINK_CUSTOMER_WINDOW_DAYS = 30;
const WINDOW_MS = LINK_CUSTOMER_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export type LinkCustomerProblem = "NOT_COMPLETED" | "VOIDED" | "HAS_CUSTOMER" | "TOO_OLD";

/**
 * ¿Se puede vincular esta cita a un cliente ahora? Solo una visita atendida (COMPLETED, sin asistencia anulada),
 * sin perfil (invitado o llegada sin cita) y que empezó hace como mucho 30 días.
 */
export function linkCustomerProblem(
  a: { status: AppointmentStatus; profileId: string | null; attendanceVoidedAt: Date | null; startsAt: Date },
  now: Date,
): LinkCustomerProblem | null {
  if (a.status !== "COMPLETED") return "NOT_COMPLETED";
  if (a.attendanceVoidedAt) return "VOIDED";
  if (a.profileId) return "HAS_CUSTOMER";
  if (now.getTime() - a.startsAt.getTime() > WINDOW_MS) return "TOO_OLD";
  return null;
}

/**
 * Estado del sello tras vincular. Un invitado quedó en NOT_APPLICABLE/GUEST al registrar la asistencia; con perfil
 * ese motivo ya no aplica, así que vuelve a NONE (sin sello). Vincular NUNCA sella: el sello se da después con
 * "Dar sello" (misma clave `appt_<id>`), y solo el día local de la cita (INC-05). Otros estados no cambian.
 */
export function stampStateAfterLink(a: { stampStatus: AppointmentStampStatus; stampDenialReason: string | null }): {
  stampStatus: AppointmentStampStatus;
  stampDenialReason: string | null;
} {
  if (a.stampStatus === "NOT_APPLICABLE" && a.stampDenialReason === "GUEST") return { stampStatus: "NONE", stampDenialReason: null };
  return { stampStatus: a.stampStatus, stampDenialReason: a.stampDenialReason };
}
