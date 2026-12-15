import { assertPermission, assertSuperAdmin, can, membershipFor, type StaffActor } from "@/server/auth/rbac";
import { withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { ACTIVE_APPOINTMENT_STATUSES } from "./appointments";
import { isAppointmentsEnabled, overrideToValue, valueToOverride } from "./domain";
import { professionalLinkProblem } from "./links";
import { activeSchema, appointmentsOverrideSchema, catalogServiceSchema, professionalSchema, professionalUpdateSchema } from "./schemas";
import { affectedAppointmentsTx, type AffectedAppointments } from "./tx-helpers";

const MODULE_NOT_FOUND = () => errors.notFound("El módulo de citas");
const SERVICE_NAME_TAKEN = () =>
  new AppError("CONFLICT", "Ya existe un servicio con ese nombre.", { name: ["Ya existe un servicio con ese nombre."] });

export async function moduleEnabled(tx: Tx, businessId: string): Promise<boolean> {
  const b = await tx.business.findUnique({
    where: { id: businessId },
    select: { category: true, settings: { select: { appointmentsEnabled: true } } },
  });
  return b !== null && isAppointmentsEnabled({ category: b.category, appointmentsEnabled: b.settings?.appointmentsEnabled ?? null });
}

/** El módulo desactivado se comporta como inexistente (NOT_FOUND), igual que un recurso de otro negocio. */
export async function assertModuleEnabled(tx: Tx, businessId: string): Promise<void> {
  if (!(await moduleEnabled(tx, businessId))) throw MODULE_NOT_FOUND();
}

function rethrowServiceName(err: unknown): never {
  if (isUniqueViolation(err, "catalog_services_name_unique")) throw SERVICE_NAME_TAKEN();
  throw err;
}

// ───────────────────────── Activación ─────────────────────────

/** Para la navegación del panel: no lanza si el módulo está apagado o el actor no puede verlo. */
export async function isBarbershopEnabledFor(actor: StaffActor, businessId: string): Promise<boolean> {
  if (!can(actor, "appointment:read", businessId)) return false;
  return withTenant(businessId, (tx) => moduleEnabled(tx, businessId));
}

/** Estado de la anulación para la ficha del super admin. */
export async function getAppointmentsOverride(actor: StaffActor, businessId: string) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  return withPlatform(async (tx) => {
    const b = await tx.business.findUnique({
      where: { id },
      select: { category: true, settings: { select: { appointmentsEnabled: true } } },
    });
    if (!b) throw errors.notFound("El negocio");
    const value = b.settings?.appointmentsEnabled ?? null;
    return { mode: valueToOverride(value), enabled: isAppointmentsEnabled({ category: b.category, appointmentsEnabled: value }) };
  });
}

/** Solo el super admin activa o desactiva el módulo a mano ("auto" = según la categoría). */
export async function setAppointmentsOverride(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { mode } = parseInput(appointmentsOverrideSchema, input);
  const value = overrideToValue(mode);
  await withPlatform(async (tx) => {
    const exists = await tx.business.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw errors.notFound("El negocio");
    await tx.businessSettings.upsert({
      where: { businessId: id },
      create: { businessId: id, appointmentsEnabled: value },
      update: { appointmentsEnabled: value },
    });
    await audit(tx, actor, {
      businessId: id,
      action: "business.appointments_override",
      entityType: "business",
      entityId: id,
      metadata: { mode },
      ip: ctx.ip,
    });
  });
}

// ───────────────────────── Catálogo (lectura) ─────────────────────────

/** Barberos y servicios del negocio (activos primero), con cuántas citas futuras activas tiene cada uno. */
export async function getBarbershopCatalog(actor: StaffActor, businessId: string) {
  assertPermission(actor, "appointment:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
    const professionals = await tx.professional.findMany({
      where: { businessId },
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      include: { membership: { select: { id: true, user: { select: { name: true } } } } },
    });
    // Miembros activos para el vínculo "Mis citas" (INC-14): solo para quien gestiona barberos.
    const staff = can(actor, "schedule:manage", businessId)
      ? await tx.businessMembership.findMany({
          where: { businessId, status: "ACTIVE" },
          orderBy: { createdAt: "asc" },
          select: { id: true, role: true, user: { select: { name: true } } },
        })
      : [];
    const services = await tx.catalogService.findMany({
      where: { businessId },
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    const future = { businessId, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] }, startsAt: { gte: new Date() } };
    const byProfessional = await tx.appointment.groupBy({ by: ["professionalId"], where: future, _count: { _all: true } });
    const byService = await tx.appointment.groupBy({ by: ["serviceId"], where: future, _count: { _all: true } });
    const pCount = new Map(byProfessional.map((r) => [r.professionalId, r._count._all]));
    const sCount = new Map(byService.map((r) => [r.serviceId, r._count._all]));
    return {
      currency: business.currency,
      professionals: professionals.map(({ membership, ...p }) => ({
        ...p,
        linkedMemberName: membership?.user.name ?? null,
        futureAppointments: pCount.get(p.id) ?? 0,
      })),
      staff: staff.map((m) => ({ id: m.id, role: m.role, name: m.user.name })),
      services: services.map((x) => ({ ...x, futureAppointments: sCount.get(x.id) ?? 0 })),
    };
  });
}

// ───────────────────────── Barberos ─────────────────────────

const PROFESSIONAL_NAME_TAKEN = () =>
  new AppError("CONFLICT", "Ya hay un profesional activo con ese nombre. Usa un nombre distinto (por ejemplo, con la inicial del apellido).", {
    name: ["Ya hay un profesional activo con ese nombre."],
  });

const MEMBER_ALREADY_LINKED = () =>
  new AppError("CONFLICT", "Esa persona ya está vinculada a otro profesional.", { membershipId: ["Ya está vinculada a otro profesional."] });

function rethrowProfessionalName(err: unknown): never {
  if (isUniqueViolation(err, "professionals_active_name_unique")) throw PROFESSIONAL_NAME_TAKEN();
  if (isUniqueViolation(err, "professionals_membership_unique")) throw MEMBER_ALREADY_LINKED();
  throw err;
}

/**
 * Valida el vínculo barbero ↔ membresía (INC-14) y bloquea la membresía (FOR SHARE) hasta el final de la
 * transacción: una revocación concurrente espera y su trigger rompe el vínculo después. Otra empresa → NOT_FOUND.
 */
async function assertLinkableMembership(tx: Tx, businessId: string, membershipId: string, professionalId: string) {
  const rows = await tx.$queryRaw<{ status: "ACTIVE" | "REVOKED" }[]>`
    SELECT status FROM business_memberships WHERE id = ${membershipId}::uuid AND business_id = ${businessId}::uuid FOR SHARE`;
  const problem = professionalLinkProblem(rows[0] ?? null);
  if (problem === "NOT_FOUND") throw errors.notFound("El miembro del equipo");
  if (problem === "INACTIVE") throw new AppError("VALIDATION", "Esa persona ya no tiene acceso al negocio.", { membershipId: ["Ya no tiene acceso."] });
  const taken = await tx.professional.findFirst({ where: { businessId, membershipId, id: { not: professionalId } }, select: { id: true } });
  if (taken) throw MEMBER_ALREADY_LINKED();
}

export async function createProfessional(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const data = parseInput(professionalSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const p = await tx.professional.create({ data: { ...data, businessId } });
    await audit(tx, actor, { businessId, action: "professional.created", entityType: "professional", entityId: p.id, ip: ctx.ip });
    return p;
  }).catch(rethrowProfessionalName);
}

/**
 * Editar nombre y orden y, opcionalmente (INC-14, CIT-16), vincular o desvincular una membresía activa del mismo
 * negocio para "Mis citas". El vínculo es un filtro de la agenda, no un permiso. Se audita aparte (sin datos personales).
 */
export async function updateProfessional(actor: StaffActor, businessId: string, professionalId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, professionalId);
  const { membershipId, ...data } = parseInput(professionalUpdateSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await tx.professional.findFirst({ where: { id, businessId }, select: { membershipId: true } });
    if (!before) throw errors.notFound("El profesional");
    const linkChanged = membershipId !== undefined && membershipId !== before.membershipId;
    if (linkChanged && membershipId) await assertLinkableMembership(tx, businessId, membershipId, id);
    await tx.professional.update({ where: { id }, data: { ...data, ...(linkChanged ? { membershipId } : {}) } });
    await audit(tx, actor, { businessId, action: "professional.updated", entityType: "professional", entityId: id, ip: ctx.ip });
    if (linkChanged) {
      await audit(tx, actor, {
        businessId,
        action: membershipId ? "professional.linked" : "professional.unlinked",
        entityType: "professional",
        entityId: id,
        metadata: { membershipId: membershipId ?? null, previousMembershipId: before.membershipId },
        ip: ctx.ip,
      });
    }
    return tx.professional.findUniqueOrThrow({ where: { id } });
  }).catch(rethrowProfessionalName);
}

/** Barbero vinculado a la membresía del usuario en este negocio (INC-14), o null. Sin autorización: la hace quien llama. */
export async function myProfessionalTx(tx: Tx, actor: StaffActor, businessId: string): Promise<{ id: string; name: string; active: boolean } | null> {
  const membership = membershipFor(actor, businessId);
  if (!membership) return null;
  return tx.professional.findFirst({ where: { businessId, membershipId: membership.membershipId }, select: { id: true, name: true, active: true } });
}

/**
 * Activar o desactivar (no se borra: las citas lo referencian). Desactivar no cancela citas: devuelve
 * cuántas citas futuras activas tiene, para avisar. Reactivar falla con CONFLICT si otro barbero activo
 * ya usa el mismo nombre. Si ya estaba en ese estado no hace nada (ni audita).
 */
export async function setProfessionalActive(
  actor: StaffActor,
  businessId: string,
  professionalId: string,
  input: unknown,
  ctx: RequestContext,
): Promise<AffectedAppointments> {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, professionalId);
  const { active } = parseInput(activeSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const current = await tx.professional.findFirst({ where: { id, businessId }, select: { active: true } });
    if (!current) throw errors.notFound("El profesional");
    if (current.active !== active) {
      await tx.professional.update({ where: { id }, data: { active } });
      await audit(tx, actor, {
        businessId,
        action: active ? "professional.activated" : "professional.deactivated",
        entityType: "professional",
        entityId: id,
        ip: ctx.ip,
      });
    }
    return active ? { affectedAppointments: 0, firstAffectedDate: null } : affectedAppointmentsTx(tx, businessId, { professionalId: id });
  }).catch(rethrowProfessionalName);
}

// ───────────────────────── Servicios ─────────────────────────

export async function createCatalogService(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const { price, ...data } = parseInput(catalogServiceSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const s = await tx.catalogService.create({ data: { ...data, priceCents: price, businessId } });
    await audit(tx, actor, {
      businessId,
      action: "service.created",
      entityType: "catalog_service",
      entityId: s.id,
      metadata: { durationMinutes: s.durationMinutes, priceCents: s.priceCents },
      ip: ctx.ip,
    });
    return s;
  }).catch(rethrowServiceName);
}

/** Editar el servicio no cambia las citas existentes (guardan una copia de nombre, duración y precio). */
export async function updateCatalogService(actor: StaffActor, businessId: string, serviceId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, serviceId);
  const { price, ...data } = parseInput(catalogServiceSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await tx.catalogService.findFirst({ where: { id, businessId } });
    if (!before) throw errors.notFound("El servicio");
    const s = await tx.catalogService.update({ where: { id }, data: { ...data, priceCents: price } });
    await audit(tx, actor, {
      businessId,
      action: "service.updated",
      entityType: "catalog_service",
      entityId: id,
      metadata: {
        durationMinutes: { from: before.durationMinutes, to: s.durationMinutes },
        priceCents: { from: before.priceCents, to: s.priceCents },
      },
      ip: ctx.ip,
    });
    return s;
  }).catch(rethrowServiceName);
}

/** Igual que con los barberos: desactivar avisa cuántas citas futuras activas usan el servicio. */
export async function setCatalogServiceActive(
  actor: StaffActor,
  businessId: string,
  serviceId: string,
  input: unknown,
  ctx: RequestContext,
): Promise<AffectedAppointments> {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, serviceId);
  const { active } = parseInput(activeSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const current = await tx.catalogService.findFirst({ where: { id, businessId }, select: { active: true } });
    if (!current) throw errors.notFound("El servicio");
    if (current.active !== active) {
      await tx.catalogService.update({ where: { id }, data: { active } });
      await audit(tx, actor, {
        businessId,
        action: active ? "service.activated" : "service.deactivated",
        entityType: "catalog_service",
        entityId: id,
        ip: ctx.ip,
      });
    }
    return active ? { affectedAppointments: 0, firstAffectedDate: null } : affectedAppointmentsTx(tx, businessId, { serviceId: id });
  });
}
