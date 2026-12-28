import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { assertPermission, assertSuperAdmin, type StaffActor } from "@/server/auth/rbac";
import { deleteAllUserSessions } from "@/server/auth/session-store";
import { prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { LOCALE_DEFAULTS } from "@/lib/locale-options";
import { hexColor, paginationSchema, parseInput, toPage, uuidSchema } from "@/server/lib/validation";
import { requestStaffPasswordReset } from "@/server/modules/auth/service";

// ───────────────────────── Configuración global ─────────────────────────

export const platformSettingsSchema = z.object({
  general: z
    .object({
      platformName: z.string().trim().min(2).max(60).default("MiClubCR"),
      supportEmail: z.string().trim().email().or(z.literal("")).default(""),
      // Número de WhatsApp de ventas (E.164, p. ej. +50688888888): alimenta los botones de contacto del landing.
      salesWhatsApp: z.string().trim().regex(/^\+[1-9][0-9]{6,15}$/, "Número E.164, p. ej. +50688888888.").or(z.literal("")).default(""),
      defaultCountry: z.string().regex(/^[A-Z]{2}$/).default(LOCALE_DEFAULTS.country),
      defaultTimezone: z.string().default(LOCALE_DEFAULTS.timezone),
      defaultCurrency: z.string().regex(/^[A-Z]{3}$/).default(LOCALE_DEFAULTS.currency),
    })
    .default({ platformName: "MiClubCR", supportEmail: "", salesWhatsApp: "", defaultCountry: LOCALE_DEFAULTS.country, defaultTimezone: LOCALE_DEFAULTS.timezone, defaultCurrency: LOCALE_DEFAULTS.currency }),
  branding: z
    .object({ primaryColor: hexColor.default("#111827"), accentColor: hexColor.default("#F59E0B") })
    .default({ primaryColor: "#111827", accentColor: "#F59E0B" }),
  security: z
    .object({
      /** Días que un negocio debe estar archivado antes de poder eliminarse. */
      retentionDaysBeforePurge: z.coerce.number().int().min(0).max(3650).default(30),
      /** Versión vigente de los términos que aceptan los clientes. */
      termsVersion: z.string().trim().min(1).max(20).default("2026-12"),
    })
    .default({ retentionDaysBeforePurge: 30, termsVersion: "2026-12" }),
  subscription: z
    .object({
      /** Días de prueba gratuita que recibe cada negocio nuevo. */
      defaultTrialDays: z.coerce.number().int().min(0).max(365).default(30),
      /** Instrucciones de pago (texto plano) que ve un negocio con la suscripción vencida. */
      paymentInstructions: z.string().trim().max(1000).default(""),
    })
    .default({ defaultTrialDays: 30, paymentInstructions: "" }),
});
export type PlatformSettings = z.infer<typeof platformSettingsSchema>;
const SECTIONS = ["general", "branding", "security", "subscription"] as const;
export type PlatformSettingsSection = (typeof SECTIONS)[number];

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const rows = await prismaBase().platformSetting.findMany({ where: { key: { in: [...SECTIONS] } } });
  const raw = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const parsed = platformSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : platformSettingsSchema.parse({});
}

export async function updatePlatformSettings(
  actor: StaffActor,
  section: (typeof SECTIONS)[number],
  input: unknown,
  ctx: RequestContext,
) {
  assertSuperAdmin(actor);
  if (!SECTIONS.includes(section)) throw errors.notFound("La sección");
  const value = parseInput(platformSettingsSchema.shape[section], input) as Prisma.InputJsonValue;
  await withPlatform(async (tx) => {
    await tx.platformSetting.upsert({
      where: { key: section },
      create: { key: section, value, updatedById: actor.userId },
      update: { value, updatedById: actor.userId },
    });
    await audit(tx, actor, { businessId: null, action: "platform.settings_updated", entityType: "platform_setting", entityId: section, metadata: { section }, ip: ctx.ip });
  });
}

/** Estado de integraciones (sin exponer secretos). */
export function integrationStatus() {
  const e = process.env;
  const apple = ["WALLET_AUTH_SECRET", "APPLE_PASS_TYPE_ID", "APPLE_TEAM_ID", "APPLE_PASS_CERT_PEM_BASE64", "APPLE_PASS_KEY_PEM_BASE64", "APPLE_WWDR_CERT_PEM_BASE64"];
  const google = ["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64"];
  const missing = (keys: string[]) => keys.filter((k) => !e[k]);
  return {
    apple: { configured: missing(apple).length === 0, missing: missing(apple) },
    google: { configured: missing(google).length === 0, missing: missing(google) },
    email: { configured: Boolean(e.SMTP_URL), missing: e.SMTP_URL ? [] : ["SMTP_URL"] },
    cron: { configured: Boolean(e.CRON_SECRET), missing: e.CRON_SECRET ? [] : ["CRON_SECRET"] },
  };
}

// ───────────────────────── Usuarios ─────────────────────────

const userListSchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
});

export async function listUsers(actor: StaffActor, query: unknown) {
  assertSuperAdmin(actor);
  const q = parseInput(userListSchema, query);
  const where: Prisma.UserWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.q ? { OR: [{ name: { contains: q.q, mode: "insensitive" } }, { email: { contains: q.q.toLowerCase() } }] } : {}),
  };
  return withPlatform(async (tx) => {
    const [items, total] = await Promise.all([
      tx.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          platformRole: true,
          lastLoginAt: true,
          createdAt: true,
          memberships: {
            where: { status: "ACTIVE" },
            select: { id: true, role: true, business: { select: { id: true, name: true, slug: true } } },
          },
        },
      }),
      tx.user.count({ where }),
    ]);
    return toPage(items, total, q.page, q.pageSize);
  });
}

export async function setUserStatus(actor: StaffActor, userId: string, status: "ACTIVE" | "SUSPENDED", ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, userId);
  if (id === actor.userId) throw new AppError("FORBIDDEN", "No puedes suspender tu propia cuenta.");
  await withPlatform(async (tx) => {
    const r = await tx.user.updateMany({ where: { id }, data: { status } });
    if (r.count === 0) throw errors.notFound("El usuario");
    await audit(tx, actor, { businessId: null, action: status === "SUSPENDED" ? "user.suspended" : "user.reactivated", entityType: "user", entityId: id, ip: ctx.ip });
  });
  if (status === "SUSPENDED") await deleteAllUserSessions(id);
}

export async function setPlatformRole(actor: StaffActor, userId: string, role: "USER" | "SUPER_ADMIN", ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, userId);
  if (id === actor.userId) throw new AppError("FORBIDDEN", "No puedes cambiar tu propio rol de plataforma.");
  await withPlatform(async (tx) => {
    const r = await tx.user.updateMany({ where: { id }, data: { platformRole: role } });
    if (r.count === 0) throw errors.notFound("El usuario");
    await audit(tx, actor, { businessId: null, action: "user.platform_role_changed", entityType: "user", entityId: id, metadata: { role }, ip: ctx.ip });
  });
}

/** "Restablecer acceso": cierra sesiones y envía enlace de nueva contraseña. */
export async function resetUserAccess(actor: StaffActor, userId: string, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, userId);
  const user = await prismaBase().user.findUnique({ where: { id }, select: { email: true } });
  if (!user) throw errors.notFound("El usuario");
  await deleteAllUserSessions(id);
  await requestStaffPasswordReset({ email: user.email }, { ...ctx, ip: `admin:${actor.userId}` });
  await withPlatform((tx) =>
    audit(tx, actor, { businessId: null, action: "user.access_reset", entityType: "user", entityId: id, ip: ctx.ip }),
  );
}

// ───────────────────────── Estadísticas globales ─────────────────────────

export async function getPlatformStats(actor: StaffActor) {
  assertSuperAdmin(actor);
  return withPlatform(async (tx) => {
    const [byStatus, customers, cards, stamps, redeemed, growth, topBusinesses] = await Promise.all([
      tx.business.groupBy({ by: ["status"], _count: { _all: true } }),
      tx.customer.count(),
      tx.loyaltyCard.count(),
      tx.stampTransaction.count({ where: { type: "STAMP" } }),
      tx.reward.count({ where: { status: "REDEEMED" } }),
      tx.$queryRaw<{ month: Date; businesses: number; customers: number }[]>`
        WITH months AS (
          SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS month
        )
        SELECT m.month,
          (SELECT count(*)::int FROM businesses b WHERE date_trunc('month', b.created_at) = m.month) AS businesses,
          (SELECT count(*)::int FROM customers c WHERE date_trunc('month', c.created_at) = m.month) AS customers
        FROM months m ORDER BY m.month`,
      tx.$queryRaw<{ id: string; name: string; slug: string; stamps: number; redemptions: number }[]>`
        SELECT b.id, b.name, b.slug,
          (SELECT count(*)::int FROM stamp_transactions s WHERE s.business_id = b.id AND s.type = 'STAMP' AND s.created_at > now() - interval '30 days') AS stamps,
          (SELECT count(*)::int FROM rewards r WHERE r.business_id = b.id AND r.status = 'REDEEMED' AND r.redeemed_at > now() - interval '30 days') AS redemptions
        FROM businesses b WHERE b.status = 'ACTIVE'
        ORDER BY stamps DESC, b.name LIMIT 10`,
    ]);
    const count = (s: string) => byStatus.find((x) => x.status === s)?._count._all ?? 0;
    return {
      businesses: { total: byStatus.reduce((a, b) => a + b._count._all, 0), active: count("ACTIVE"), suspended: count("SUSPENDED"), archived: count("ARCHIVED") },
      customers,
      cards,
      stamps,
      redeemed,
      growth: growth.map((g) => ({ month: g.month.toISOString().slice(0, 7), businesses: g.businesses, customers: g.customers })),
      topBusinesses,
    };
  });
}

// ───────────────────────── Auditoría ─────────────────────────

const auditQuerySchema = paginationSchema.extend({
  action: z.string().trim().max(60).optional(),
  businessId: uuidSchema.optional(),
});

export async function listAuditLogs(actor: StaffActor, query: unknown, scope: { businessId?: string } = {}) {
  const q = parseInput(auditQuerySchema, query);
  const fetch = async (tx: import("@/server/db/tenant").Tx, where: Prisma.AuditLogWhereInput) => {
    const [items, total] = await Promise.all([
      tx.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.auditLog.count({ where }),
    ]);
    const actorIds = [...new Set(items.filter((i) => i.actorType === "USER" && i.actorId).map((i) => i.actorId!))];
    const users = await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return toPage(items.map((i) => ({ ...i, actorName: i.actorId ? (names.get(i.actorId) ?? null) : null })), total, q.page, q.pageSize);
  };
  const actionFilter = q.action ? { action: { startsWith: q.action } } : {};

  if (scope.businessId) {
    assertPermission(actor, "audit:read", scope.businessId);
    return withTenant(scope.businessId, (tx) => fetch(tx, { businessId: scope.businessId, ...actionFilter }));
  }
  assertSuperAdmin(actor);
  return withPlatform((tx) => fetch(tx, { ...(q.businessId ? { businessId: q.businessId } : {}), ...actionFilter }));
}
