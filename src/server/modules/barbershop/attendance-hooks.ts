import type { Appointment } from "@/generated/prisma/client";
import type { StaffActor } from "@/server/auth/rbac";
import type { Tx } from "@/server/db/tenant";

/**
 * Gancho de INC-05 (sello al completar). Se llama dentro de la misma transacción cada vez que se registra
 * una asistencia (completar una cita o una llegada sin cita), con la cita ya en COMPLETED.
 *
 * Hoy no hace nada a propósito: INC-04 no toca los caminos de sellos. En INC-05, según
 * `appointmentStampMode` (OFF | OFFER | AUTO), aquí se sellará la tarjeta del perfil (`appointment.profileId`)
 * con la clave de idempotencia `appt_<appointment.id>` (el modo OFFER devolverá la oferta a la pantalla).
 * La vista `customer_visits` ya excluye los sellos con esa clave para no contar dos veces la misma visita.
 */
export async function afterAttendanceRecorded(_tx: Tx, _actor: StaffActor, _appointment: Appointment): Promise<void> {}
