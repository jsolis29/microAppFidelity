import type { Tx } from "@/server/db/tenant";

/**
 * Encola la confirmación en la MISMA transacción que confirma la cita: agendar no depende de que Meta responda.
 * Sin WhatsApp activo en el negocio no hace nada. El recordatorio no se encola aquí: se calcula al llegar su hora
 * (dispatch.ts), así cancelar o mover una cita no deja mensajes viejos.
 */
export async function enqueueConfirmation(tx: Tx, businessId: string, appointment: { id: string; startsAt: Date }, now: Date): Promise<void> {
  if (appointment.startsAt.getTime() <= now.getTime()) return;
  const account = await tx.whatsappAccount.findUnique({ where: { businessId }, select: { mode: true, confirmationEnabled: true } });
  if (!account || account.mode === "OFF" || !account.confirmationEnabled) return;
  await tx.whatsappMessage.create({
    data: { businessId, appointmentId: appointment.id, kind: "CONFIRMATION", appointmentStartsAt: appointment.startsAt, nextAttemptAt: now, createdAt: now },
  });
}
