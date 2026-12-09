import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/server/db/tenant";
import type { CustomerActor, StaffActor } from "@/server/auth/rbac";

export type AuditActor = StaffActor | CustomerActor | { kind: "system" };

export interface AuditEntry {
  businessId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Sin datos personales ni secretos. */
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
}

/** Registra una entrada de auditoría dentro de la misma transacción que la operación. */
export async function audit(tx: Tx, actor: AuditActor, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      businessId: entry.businessId,
      actorType: actor.kind === "staff" ? "USER" : actor.kind === "customer" ? "CUSTOMER" : "SYSTEM",
      actorId: actor.kind === "staff" ? actor.userId : actor.kind === "customer" ? actor.customerId : null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata,
      ip: entry.ip ?? null,
    },
  });
}
