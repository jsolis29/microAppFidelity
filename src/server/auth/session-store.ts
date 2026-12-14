import type { SessionKind } from "@/generated/prisma/enums";
import { prismaBase } from "@/server/db/client";
import { generateToken, hashToken } from "./crypto";
import type { CustomerActor, StaffActor } from "./rbac";

export const SESSION_TTL_MS: Record<SessionKind, number> = {
  STAFF: 7 * 24 * 60 * 60 * 1000, // 7 días
  CUSTOMER: 180 * 24 * 60 * 60 * 1000, // 180 días (tarjeta en el teléfono del cliente)
};
/** Las sesiones solo se renuevan si han pasado más de este tiempo (evita escrituras por petición). */
const TOUCH_INTERVAL_MS = 15 * 60 * 1000;

export async function createSession(
  input: { kind: "STAFF"; userId: string } | { kind: "CUSTOMER"; customerId: string; verified: boolean },
  userAgent?: string | null,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS[input.kind]);
  await prismaBase().session.create({
    data: {
      tokenHash: hashToken(token),
      kind: input.kind,
      verified: input.kind === "STAFF" ? true : input.verified,
      userId: input.kind === "STAFF" ? input.userId : null,
      customerId: input.kind === "CUSTOMER" ? input.customerId : null,
      expiresAt,
      userAgent: userAgent?.slice(0, 300) ?? null,
    },
  });
  return { token, expiresAt };
}

export async function deleteSession(token: string): Promise<void> {
  await prismaBase().session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

/** Revoca las sesiones de cliente sin verificar (alguien demostró poseer el correo). */
export async function revokeUnverifiedCustomerSessions(customerId: string, exceptSessionId?: string): Promise<void> {
  await prismaBase().session.deleteMany({
    where: { customerId, verified: false, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
  });
}

export async function deleteAllUserSessions(userId: string): Promise<void> {
  await prismaBase().session.deleteMany({ where: { userId } });
}

async function loadSession(token: string, kind: SessionKind) {
  if (!token || token.length > 100) return null;
  const db = prismaBase();
  const session = await db.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session || session.kind !== kind) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  if (now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.update({
      where: { id: session.id },
      data: { lastUsedAt: new Date(now), expiresAt: new Date(now + SESSION_TTL_MS[kind]) },
    });
  }
  return session;
}

/**
 * Resuelve el actor del personal desde el token de sesión.
 * Las membresías se leen con contexto de plataforma porque el usuario puede pertenecer a
 * varios negocios; solo se devuelven las del propio usuario.
 */
export async function resolveStaffActor(token: string): Promise<StaffActor | null> {
  const session = await loadSession(token, "STAFF");
  if (!session?.userId) return null;
  const db = prismaBase();
  const user = await db.user.findUnique({ where: { id: session.userId } });
  if (!user || user.status !== "ACTIVE") return null;

  const memberships = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
    return tx.businessMembership.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      include: { business: { select: { id: true, slug: true, name: true, status: true, trialEndsAt: true, paidUntil: true } } },
      orderBy: { createdAt: "asc" },
    });
  });

  return {
    kind: "staff",
    userId: user.id,
    sessionId: session.id,
    email: user.email,
    name: user.name,
    platformRole: user.platformRole,
    memberships: memberships
      .filter((m) => m.business.status !== "ARCHIVED")
      .map((m) => ({
        membershipId: m.id,
        businessId: m.business.id,
        businessSlug: m.business.slug,
        businessName: m.business.name,
        businessStatus: m.business.status,
        trialEndsAt: m.business.trialEndsAt,
        paidUntil: m.business.paidUntil,
        role: m.role,
      })),
  };
}

export async function resolveCustomerActor(token: string): Promise<CustomerActor | null> {
  const session = await loadSession(token, "CUSTOMER");
  if (!session?.customerId) return null;
  return { kind: "customer", customerId: session.customerId, sessionId: session.id };
}
