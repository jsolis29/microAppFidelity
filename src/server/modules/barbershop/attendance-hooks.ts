import type { Appointment } from "@/generated/prisma/client";
import type { StaffActor } from "@/server/auth/rbac";
import type { Tx } from "@/server/db/tenant";
import type { RequestContext } from "@/server/lib/request-context";
import { onAttendanceRecordedTx } from "./appointment-stamp-service";

/**
 * Se llama dentro de la misma transacción cada vez que se registra una asistencia (completar una cita o
 * una llegada sin cita), con la cita ya en COMPLETED y bloqueada. Sello al completar (INC-05), según
 * `business_settings.appointment_stamp_mode`: AUTO sella aquí con la clave `appt_<id>` (una negación no
 * deshace la asistencia: queda en `stamp_status`); OFFER deja la cita lista para "Dar sello"; OFF no hace nada.
 * Devuelve la cita con el resultado del sello.
 */
export async function afterAttendanceRecorded(
  tx: Tx,
  actor: StaffActor,
  appointment: Appointment,
  ctx: RequestContext,
  now: Date = new Date(),
): Promise<Appointment> {
  return onAttendanceRecordedTx(tx, actor, appointment, ctx, now);
}
