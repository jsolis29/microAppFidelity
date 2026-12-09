import type { Tx } from "@/server/db/tenant";

/**
 * Transactional outbox: registra la necesidad de sincronizar los pases de una tarjeta
 * en la MISMA transacción que el cambio. El worker lo procesa después; el sello no
 * depende de que Apple o Google respondan.
 * Solo se encola si la tarjeta tiene pases emitidos.
 */
export async function enqueueWalletSync(tx: Tx, businessId: string, cardId: string, reason: string): Promise<boolean> {
  const passes = await tx.walletPass.count({ where: { cardId, businessId } });
  if (passes === 0) return false;
  // Si ya hay un evento pendiente para la tarjeta, basta con ese (el worker lee el estado actual).
  const pending = await tx.walletSyncEvent.findFirst({
    where: { cardId, businessId, status: { in: ["PENDING", "FAILED"] } },
    select: { id: true },
  });
  if (pending) {
    await tx.walletSyncEvent.update({ where: { id: pending.id }, data: { nextAttemptAt: new Date(), reason } });
    return true;
  }
  await tx.walletSyncEvent.create({ data: { businessId, cardId, reason } });
  return true;
}
