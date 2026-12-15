/**
 * Enlace para agendar de un negocio (lado del personal).
 *
 * El código es la única puerta: identifica a UN negocio, es aleatorio (192 bits) y no aparece en ninguna página
 * pública ni en "Mis tarjetas". Cambiarlo o desactivarlo invalida el anterior al instante.
 */
import { generateToken } from "@/server/auth/crypto";
import { assertPermission, can, type StaffActor } from "@/server/auth/rbac";
import { withTenant } from "@/server/db/tenant";
import { env } from "@/server/env";
import { audit } from "@/server/lib/audit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput } from "@/server/lib/validation";
import { bookingLinkSchema } from "./schemas";
import { assertModuleEnabled } from "./service";

export const BOOKING_TOKEN_BYTES = 24;
export const BOOKING_TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

export function bookingUrl(token: string): string {
  return `${env().APP_URL}/agendar/${token}`;
}

/** Enlace actual (null = desactivado). Lo puede ver y compartir quien atiende citas; cambiarlo, `business:update`. */
export async function getBookingLink(actor: StaffActor, businessId: string) {
  assertPermission(actor, "appointment:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const s = await tx.businessSettings.findUnique({ where: { businessId }, select: { bookingToken: true } });
    return { url: s?.bookingToken ? bookingUrl(s.bookingToken) : null, canManage: can(actor, "business:update", businessId) };
  });
}

/** `enable`: crea el enlace si no hay. `rotate`: lo reemplaza por otro. `disable`: lo quita. */
export async function setBookingLink(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "business:update", businessId);
  const { mode } = parseInput(bookingLinkSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await tx.businessSettings.findUnique({ where: { businessId }, select: { bookingToken: true } });
    if (mode === "enable" && before?.bookingToken) return { url: bookingUrl(before.bookingToken) };
    const bookingToken = mode === "disable" ? null : generateToken(BOOKING_TOKEN_BYTES);
    await tx.businessSettings.upsert({ where: { businessId }, create: { businessId, bookingToken }, update: { bookingToken } });
    // El código nunca se escribe en la auditoría.
    await audit(tx, actor, { businessId, action: "business.booking_link", entityType: "business", entityId: businessId, metadata: { mode }, ip: ctx.ip });
    return { url: bookingToken ? bookingUrl(bookingToken) : null };
  });
}
