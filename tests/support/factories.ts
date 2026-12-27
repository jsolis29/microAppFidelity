import { randomUUID } from "node:crypto";
import { withPlatform } from "@/server/db/tenant";

export function uniqueSlug(prefix = "neg") {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Por defecto el negocio tiene la suscripción pagada por un año (acceso normal). Para probar el
 * bloqueo por suscripción, pasa `trialEndsAt`/`paidUntil` en el pasado (o null).
 */
export async function createTestBusiness(
  overrides: { name?: string; slug?: string; category?: BusinessCategory; trialEndsAt?: Date | null; paidUntil?: Date | null } = {},
) {
  return withPlatform(async (tx) => {
    const business = await tx.business.create({
      data: {
        name: overrides.name ?? "Negocio de prueba",
        slug: overrides.slug ?? uniqueSlug(),
        ...(overrides.category ? { category: overrides.category } : {}),
        country: "CO",
        timezone: "America/Bogota",
        currency: "COP",
        trialEndsAt: overrides.trialEndsAt ?? null,
        paidUntil: overrides.paidUntil === undefined ? new Date(Date.now() + YEAR_MS) : overrides.paidUntil,
      },
    });
    await tx.businessSettings.create({ data: { businessId: business.id, stampCooldownSeconds: 0 } });
    return business;
  });
}

import type { BusinessCategory, MembershipRole, PlatformRole } from "@/generated/prisma/enums";
import { prismaBase } from "@/server/db/client";
import { createSession, resolveStaffActor } from "@/server/auth/session-store";
import { hashPassword } from "@/server/auth/password";
import type { StaffActor } from "@/server/auth/rbac";
import { createProgram } from "@/server/modules/programs/service";

export const TEST_PASSWORD = "contraseña-segura-123";

export async function createTestUser(opts: { platformRole?: PlatformRole; email?: string } = {}) {
  return prismaBase().user.create({
    data: {
      email: opts.email ?? `u-${randomUUID().slice(0, 8)}@test.local`,
      name: "Usuario Prueba",
      passwordHash: await hashPassword(TEST_PASSWORD),
      platformRole: opts.platformRole ?? "USER",
    },
  });
}

export async function addMember(businessId: string, userId: string, role: MembershipRole) {
  return withPlatform((tx) => tx.businessMembership.create({ data: { businessId, userId, role } }));
}

/** Actor real, resuelto desde una sesión (mismo camino que producción). */
export async function actorFor(userId: string): Promise<StaffActor> {
  const { token } = await createSession({ kind: "STAFF", userId });
  const actor = await resolveStaffActor(token);
  if (!actor) throw new Error("actor no resuelto");
  return actor;
}

export async function createTenantWithStaff(opts: { name?: string; category?: BusinessCategory } = {}) {
  const business = await createTestBusiness({ name: opts.name, category: opts.category });
  const owner = await createTestUser();
  const employee = await createTestUser();
  await addMember(business.id, owner.id, "OWNER");
  await addMember(business.id, employee.id, "EMPLOYEE");
  return { business, owner: await actorFor(owner.id), employee: await actorFor(employee.id) };
}

export async function createActiveProgram(
  actor: StaffActor,
  businessId: string,
  overrides: Record<string, unknown> = {},
) {
  return createProgram(actor, businessId, {
    name: "Café gratis",
    stampsRequired: 3,
    rewardDescription: "1 café gratis",
    status: "ACTIVE",
    ...overrides,
  }, {});
}

export const ctx = { ip: "127.0.0.1", userAgent: "vitest" };
export const key = () => `k_${randomUUID().replace(/-/g, "")}`;

/** Cédula física válida (9 dígitos, sin cero inicial) y distinta en cada llamada: única por negocio. */
let cedulaSeq = 100_000_000;
export const cedula = () => String(++cedulaSeq);
