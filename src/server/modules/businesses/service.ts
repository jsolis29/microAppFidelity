import type { Prisma } from "@/generated/prisma/client";
import { assertPermission, assertSuperAdmin, type StaffActor } from "@/server/auth/rbac";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, toPage, uuidSchema } from "@/server/lib/validation";
import { hashPassword } from "@/server/auth/password";
import { createSession } from "@/server/auth/session-store";
import { ipKey } from "@/server/lib/client-ip";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import { addDaysToDate, parseLocalDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { createInvitationTx, sendInvitationEmail } from "@/server/modules/staff/service";
import { deleteStoredFile, storeImage, type ImageKind } from "@/server/storage";
import {
  businessListQuerySchema,
  createBusinessSchema,
  annualPaymentSchema,
  purgeBusinessSchema,
  slugify,
  startTrialSchema,
  statusChangeSchema,
  trialEndSchema,
  updateBusinessSchema,
} from "./schemas";
import { nextPaidUntil, trialEndFrom } from "./subscription";

const SLUG_TAKEN = () => new AppError("CONFLICT", "Ese identificador público ya está en uso.", { slug: ["Ya está en uso."] });
const EMAIL_TAKEN = () => new AppError("CONFLICT", "Ese correo ya tiene una cuenta. Inicia sesión.", { email: ["Ya tiene una cuenta."] });

/** Campos visibles en la página pública del negocio. */
export const PUBLIC_BUSINESS_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  category: true,
  primaryColor: true,
  secondaryColor: true,
  logoKey: true,
  iconKey: true,
  status: true,
  timezone: true,
  address: true,
  phone: true,
  email: true,
} satisfies Prisma.BusinessSelect;

// ───────────────────────── Super admin ─────────────────────────

export async function createBusiness(actor: StaffActor, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const data = parseInput(createBusinessSchema, input);
  const { ownerEmail, ownerName: _ownerName, slug: requestedSlug, ...profile } = data;
  const { subscription } = await getPlatformSettings();

  const result = await withPlatform(async (tx) => {
    let slug = requestedSlug ?? slugify(profile.name);
    if (!requestedSlug) {
      // Slug automático: añade sufijo si ya existe.
      for (let i = 2; await tx.business.findUnique({ where: { slug }, select: { id: true } }); i++) {
        slug = `${slugify(profile.name).slice(0, 45)}-${i}`;
      }
    }
    if (slug.length < 3) slug = `${slug}-negocio`;
    // Cada negocio nuevo arranca con la prueba gratuita configurada por el super admin.
    const trialEndsAt = trialEndFrom(new Date(), subscription.defaultTrialDays);
    const business = await tx.business.create({ data: { ...profile, slug, trialEndsAt } });
    await tx.businessSettings.create({ data: { businessId: business.id } });
    const inv = await createInvitationTx(tx, {
      businessId: business.id,
      businessName: business.name,
      email: ownerEmail,
      role: "OWNER",
      invitedById: actor.userId,
    });
    await audit(tx, actor, {
      businessId: null,
      action: "business.created",
      entityType: "business",
      entityId: business.id,
      metadata: { slug: business.slug, name: business.name, trialEndsAt: trialEndsAt.toISOString() },
      ip: ctx.ip,
    });
    return { business, token: inv.token };
  }).catch((err) => {
    if (isUniqueViolation(err, "slug")) throw SLUG_TAKEN();
    throw err;
  });

  // El negocio ya existe: si el correo falla no es un error, se avisa y se reenvía desde su ficha.
  const invitationSent = await sendInvitationEmail(ownerEmail, result.business.name, "OWNER", result.token);
  return { ...result.business, invitationSent };
}

/**
 * Alta self-service de la prueba gratuita (landing): el dueño crea su negocio y su cuenta con contraseña y entra
 * directo, sin invitación por correo. Arranca con la prueba configurada por el super admin y SOLO fidelización activa
 * (las citas quedan apagadas, sea cual sea la categoría). Limitado por IP para no permitir alta masiva de negocios.
 */
export async function startFreeTrial(input: unknown, ctx: RequestContext) {
  const data = parseInput(startTrialSchema, input);
  await enforceRateLimit(`trial:ip:${ipKey(ctx.ip)}`, 5, 3600);
  const { general, branding, subscription } = await getPlatformSettings();

  const result = await withPlatform(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: data.email }, select: { id: true } });
    if (existing) throw EMAIL_TAKEN();

    let slug = slugify(data.businessName);
    if (slug.length < 3) slug = `${slug}-negocio`;
    for (let i = 2; await tx.business.findUnique({ where: { slug }, select: { id: true } }); i++) {
      slug = `${slugify(data.businessName).slice(0, 45)}-${i}`;
    }
    const trialEndsAt = trialEndFrom(new Date(), subscription.defaultTrialDays);
    const business = await tx.business.create({
      data: {
        name: data.businessName,
        slug,
        category: data.category,
        phone: data.phone,
        country: general.defaultCountry,
        timezone: general.defaultTimezone,
        currency: general.defaultCurrency,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.accentColor,
        trialEndsAt,
      },
    });
    await tx.businessSettings.create({ data: { businessId: business.id, appointmentsEnabled: false } });
    const user = await tx.user.create({
      data: { email: data.email, name: data.ownerName, passwordHash: await hashPassword(data.password), passwordChangedAt: new Date() },
    });
    await tx.businessMembership.create({ data: { businessId: business.id, userId: user.id, role: "OWNER" } });
    await audit(tx, { kind: "system" }, {
      businessId: null,
      action: "business.trial_started",
      entityType: "business",
      entityId: business.id,
      metadata: { slug: business.slug, name: business.name, category: business.category, trialEndsAt: trialEndsAt.toISOString() },
      ip: ctx.ip,
    });
    return { userId: user.id, slug: business.slug };
  }).catch((err) => {
    if (isUniqueViolation(err, "slug")) throw SLUG_TAKEN();
    if (isUniqueViolation(err, "email")) throw EMAIL_TAKEN();
    throw err;
  });

  const session = await createSession({ kind: "STAFF", userId: result.userId }, ctx.userAgent);
  return { ...session, slug: result.slug };
}

export async function listBusinesses(actor: StaffActor, query: unknown) {
  assertSuperAdmin(actor);
  const q = parseInput(businessListQuerySchema, query);
  const where: Prisma.BusinessWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: "insensitive" } },
            { slug: { contains: q.q.toLowerCase() } },
            { email: { contains: q.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.BusinessOrderByWithRelationInput =
    q.sort === "name_asc" ? { name: "asc" } : { createdAt: q.sort === "created_asc" ? "asc" : "desc" };

  return withPlatform(async (tx) => {
    const [items, total] = await Promise.all([
      tx.business.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          memberships: { where: { role: "OWNER", status: "ACTIVE" }, include: { user: { select: { name: true, email: true } } } },
          _count: { select: { cards: true, customerProfiles: true } },
        },
      }),
      tx.business.count({ where }),
    ]);
    return toPage(items, total, q.page, q.pageSize);
  });
}

export async function getBusinessForAdmin(actor: StaffActor, businessId: string) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  return withPlatform(async (tx) => {
    const business = await tx.business.findUnique({
      where: { id },
      include: {
        settings: true,
        memberships: {
          include: { user: { select: { id: true, name: true, email: true, status: true } } },
          orderBy: { createdAt: "asc" },
        },
        invitations: {
          where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, email: true, role: true, expiresAt: true },
        },
        _count: { select: { programs: true, cards: true, customerProfiles: true, stampTransactions: true } },
      },
    });
    if (!business) throw errors.notFound("El negocio");
    return business;
  });
}

const STATUS_ACTIONS = {
  SUSPENDED: { from: ["ACTIVE"], action: "business.suspended" },
  ACTIVE: { from: ["SUSPENDED", "ARCHIVED"], action: "business.reactivated" },
  ARCHIVED: { from: ["ACTIVE", "SUSPENDED"], action: "business.archived" },
} as const;

export async function setBusinessStatus(
  actor: StaffActor,
  businessId: string,
  status: keyof typeof STATUS_ACTIONS,
  input: unknown,
  ctx: RequestContext,
) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { reason } = parseInput(statusChangeSchema, input);
  const rule = STATUS_ACTIONS[status];
  await withPlatform(async (tx) => {
    const current = await tx.business.findUnique({ where: { id }, select: { status: true } });
    if (!current) throw errors.notFound("El negocio");
    if (!(rule.from as readonly string[]).includes(current.status)) {
      throw errors.precondition("El negocio no está en un estado que permita esta acción.");
    }
    await tx.business.update({
      where: { id },
      data: {
        status,
        statusReason: status === "ACTIVE" ? null : (reason ?? null),
        archivedAt: status === "ARCHIVED" ? new Date() : status === "ACTIVE" ? null : undefined,
      },
    });
    await audit(tx, actor, {
      businessId: null,
      action: rule.action,
      entityType: "business",
      entityId: id,
      metadata: { from: current.status, to: status, reason: reason ?? null },
      ip: ctx.ip,
    });
  });
}

// ───────────────────────── Suscripción ─────────────────────────

/** Máximo de años hacia adelante para fijar el fin de la prueba (evita errores de tipeo). */
const MAX_TRIAL_YEARS_AHEAD = 3;

/**
 * Fija (o extiende, o acorta) el fin de la prueba. La fecha se interpreta en la zona horaria del
 * negocio y la prueba dura hasta el final de ese día.
 */
export async function setBusinessTrialEnd(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { trialEndsOn } = parseInput(trialEndSchema, input);
  const invalid = (msg: string) => new AppError("VALIDATION", msg, { trialEndsOn: [msg] });
  if (!parseLocalDate(trialEndsOn)) throw invalid("Fecha inválida.");
  return withPlatform(async (tx) => {
    const current = await tx.business.findUnique({ where: { id }, select: { timezone: true, trialEndsAt: true } });
    if (!current) throw errors.notFound("El negocio");
    if (trialEndsOn > addDaysToDate(todayIn(current.timezone), 366 * MAX_TRIAL_YEARS_AHEAD)) {
      throw invalid(`Máximo ${MAX_TRIAL_YEARS_AHEAD} años hacia adelante.`);
    }
    const trialEndsAt = zonedTimeToUtc(addDaysToDate(trialEndsOn, 1), 0, current.timezone);
    await tx.business.update({ where: { id }, data: { trialEndsAt } });
    await audit(tx, actor, {
      businessId: null,
      action: "business.trial_set",
      entityType: "business",
      entityId: id,
      metadata: { from: current.trialEndsAt?.toISOString() ?? null, to: trialEndsAt.toISOString() },
      ip: ctx.ip,
    });
    return { trialEndsAt };
  });
}

/** "Registrar pago anual": paid_until = max(now, paid_until) + 1 año. */
export async function registerAnnualPayment(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { note } = parseInput(annualPaymentSchema, input);
  return withPlatform(async (tx) => {
    // Bloquea la fila: dos registros simultáneos suman dos años, nunca se pisan.
    const rows = await tx.$queryRaw<{ paid_until: Date | null }[]>`SELECT paid_until FROM businesses WHERE id = ${id}::uuid FOR UPDATE`;
    if (!rows[0]) throw errors.notFound("El negocio");
    const from = rows[0].paid_until;
    const paidUntil = nextPaidUntil(from, new Date());
    await tx.business.update({ where: { id }, data: { paidUntil } });
    await audit(tx, actor, {
      businessId: null,
      action: "business.payment_registered",
      entityType: "business",
      entityId: id,
      metadata: { from: from?.toISOString() ?? null, to: paidUntil.toISOString(), note: note ?? null },
      ip: ctx.ip,
    });
    return { paidUntil };
  });
}

/**
 * Eliminación definitiva según la política de retención: solo negocios ARCHIVADOS
 * durante al menos `retentionDays` (configuración global) y confirmando el slug.
 */
export async function purgeBusiness(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { confirmSlug } = parseInput(purgeBusinessSchema, input);
  const { security } = await getPlatformSettings();

  const files = await withPlatform(async (tx) => {
    const b = await tx.business.findUnique({ where: { id }, select: { slug: true, name: true, status: true, archivedAt: true, logoKey: true, iconKey: true } });
    if (!b) throw errors.notFound("El negocio");
    if (b.slug !== confirmSlug) throw new AppError("VALIDATION", "El identificador no coincide.", { confirmSlug: ["No coincide."] });
    if (b.status !== "ARCHIVED" || !b.archivedAt) throw errors.precondition("Primero archiva el negocio.");
    const minDate = new Date(Date.now() - security.retentionDaysBeforePurge * 86_400_000);
    if (b.archivedAt > minDate) {
      throw errors.precondition(`La política de retención exige ${security.retentionDaysBeforePurge} días archivado antes de eliminar.`);
    }
    const programImages = await tx.loyaltyProgram.findMany({ where: { businessId: id }, select: { imageKey: true } });
    // Las tarjetas referencian programas con RESTRICT: se eliminan primero los datos dependientes.
    await tx.stampTransaction.deleteMany({ where: { businessId: id } });
    await tx.reward.deleteMany({ where: { businessId: id } });
    await tx.loyaltyCard.deleteMany({ where: { businessId: id } });
    await tx.business.delete({ where: { id } });
    await audit(tx, actor, {
      businessId: null,
      action: "business.purged",
      entityType: "business",
      entityId: id,
      metadata: { slug: b.slug, name: b.name },
      ip: ctx.ip,
    });
    return [b.logoKey, b.iconKey, ...programImages.map((p) => p.imageKey)];
  });
  await Promise.all(files.map((k) => deleteStoredFile(k)));
}

// ───────────────────────── Negocio (tenant) ─────────────────────────

export async function getBusinessProfile(actor: StaffActor, businessId: string) {
  assertPermission(actor, "card:read", businessId);
  return withTenant(businessId, async (tx) => {
    const b = await tx.business.findUnique({ where: { id: businessId }, include: { settings: true } });
    if (!b) throw errors.notFound("El negocio");
    return b;
  });
}

export async function updateBusiness(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "business:update", businessId);
  const data = parseInput(updateBusinessSchema, input);
  const { slug, ...profile } = data;
  const canChangeSlug = actor.platformRole === "SUPER_ADMIN";

  return withTenant(businessId, async (tx) => {
    const before = await tx.business.findUnique({ where: { id: businessId } });
    if (!before) throw errors.notFound("El negocio");
    const updated = await tx.business.update({
      where: { id: businessId },
      data: { ...profile, ...(canChangeSlug && slug ? { slug } : {}) },
    });
    const changed = Object.keys(profile).filter(
      (k) => (before as Record<string, unknown>)[k] !== (updated as Record<string, unknown>)[k],
    );
    if (canChangeSlug && slug && slug !== before.slug) changed.push("slug");
    await audit(tx, actor, {
      businessId,
      action: "business.updated",
      entityType: "business",
      entityId: businessId,
      metadata: { fields: changed },
      ip: ctx.ip,
    });
    return updated;
  }).catch((err) => {
    if (isUniqueViolation(err, "slug")) throw SLUG_TAKEN();
    throw err;
  });
}

export async function updateBusinessSettings(
  actor: StaffActor,
  businessId: string,
  input: { stampCooldownSeconds: unknown },
  ctx: RequestContext,
) {
  assertPermission(actor, "business:update", businessId);
  const seconds = Number(input.stampCooldownSeconds);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 86_400) {
    throw new AppError("VALIDATION", "Valor inválido.", { stampCooldownSeconds: ["Entre 0 y 86400 segundos."] });
  }
  await withTenant(businessId, async (tx) => {
    await tx.businessSettings.upsert({
      where: { businessId },
      create: { businessId, stampCooldownSeconds: seconds },
      update: { stampCooldownSeconds: seconds },
    });
    await audit(tx, actor, {
      businessId,
      action: "business.settings_updated",
      entityType: "business",
      entityId: businessId,
      metadata: { stampCooldownSeconds: seconds },
      ip: ctx.ip,
    });
  });
}

export async function uploadBusinessImage(
  actor: StaffActor,
  businessId: string,
  kind: Extract<ImageKind, "logo" | "icon">,
  file: File,
  ctx: RequestContext,
) {
  assertPermission(actor, "business:update", businessId);
  const key = await storeImage(file, businessId, kind);
  const field = kind === "logo" ? "logoKey" : "iconKey";
  const previous = await withTenant(businessId, async (tx) => {
    const before = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { logoKey: true, iconKey: true } });
    await tx.business.update({ where: { id: businessId }, data: { [field]: key } });
    await audit(tx, actor, { businessId, action: `business.${kind}_updated`, entityType: "business", entityId: businessId, ip: ctx.ip });
    return before[field];
  }).catch(async (err) => {
    await deleteStoredFile(key);
    throw err;
  });
  await deleteStoredFile(previous);
  return key;
}

// ───────────────────────── Público ─────────────────────────

/** Negocio ACTIVO por slug, solo con campos públicos. */
export async function getPublicBusinessBySlug(slug: string) {
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null;
  return withPlatform((tx) =>
    tx.business.findFirst({ where: { slug, status: "ACTIVE" }, select: PUBLIC_BUSINESS_SELECT }),
  );
}

/** Para servir pases/tarjetas: datos de marca de un negocio por id (cualquier estado). */
export async function getBusinessBranding(businessId: string) {
  return withTenant(businessId, (tx) =>
    tx.business.findUniqueOrThrow({ where: { id: businessId }, select: PUBLIC_BUSINESS_SELECT }),
  );
}
