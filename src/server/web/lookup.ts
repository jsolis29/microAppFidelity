import "server-only";
import { withPlatform } from "@/server/db/tenant";

/** Solo para SUPER_ADMIN ya verificado: negocio por slug en cualquier estado. */
export async function getPublicBusinessBySlugAnyStatus(slug: string) {
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null;
  return withPlatform((tx) => tx.business.findUnique({ where: { slug }, select: { id: true, slug: true, name: true, status: true, trialEndsAt: true, paidUntil: true } }));
}
