import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { programAvailability } from "@/server/modules/loyalty/domain";
import { deleteStoredFile, storeImage } from "@/server/storage";
import { programSchema } from "./schemas";

export async function listPrograms(actor: StaffActor, businessId: string) {
  assertPermission(actor, "card:read", businessId);
  return withTenant(businessId, async (tx) => {
    const programs = await tx.loyaltyProgram.findMany({
      where: { businessId, status: { not: "ARCHIVED" } },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: { _count: { select: { cards: true } } },
    });
    const redeemed = await tx.reward.groupBy({
      by: ["programId"],
      where: { businessId, status: "REDEEMED" },
      _count: { _all: true },
    });
    const byProgram = new Map(redeemed.map((r) => [r.programId, r._count._all]));
    return programs.map((p) => ({ ...p, redeemedCount: byProgram.get(p.id) ?? 0 }));
  });
}

export async function getProgram(actor: StaffActor, businessId: string, programId: string) {
  assertPermission(actor, "card:read", businessId);
  const id = parseInput(uuidSchema, programId);
  return withTenant(businessId, async (tx) => {
    const p = await tx.loyaltyProgram.findFirst({ where: { id, businessId }, include: { _count: { select: { cards: true } } } });
    if (!p) throw errors.notFound("El programa");
    return p;
  });
}

export async function createProgram(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "program:manage", businessId);
  const data = parseInput(programSchema, input);
  return withTenant(businessId, async (tx) => {
    const program = await tx.loyaltyProgram.create({
      data: { ...data, startsAt: data.startsAt ?? new Date(), businessId },
    });
    await audit(tx, actor, {
      businessId,
      action: "program.created",
      entityType: "program",
      entityId: program.id,
      metadata: { name: program.name, stampsRequired: program.stampsRequired, status: program.status },
      ip: ctx.ip,
    });
    return program;
  });
}

export async function updateProgram(actor: StaffActor, businessId: string, programId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "program:manage", businessId);
  const id = parseInput(uuidSchema, programId);
  const data = parseInput(programSchema, input);
  return withTenant(businessId, async (tx) => {
    const before = await tx.loyaltyProgram.findFirst({ where: { id, businessId }, include: { _count: { select: { cards: true } } } });
    if (!before || before.status === "ARCHIVED") throw errors.notFound("El programa");
    // Cambiar los sellos requeridos con tarjetas emitidas alteraría el progreso de los clientes.
    if (before._count.cards > 0 && data.stampsRequired !== before.stampsRequired) {
      throw new AppError("PRECONDITION_FAILED", "No se pueden cambiar los sellos requeridos de un programa con tarjetas emitidas. Crea un programa nuevo.", {
        stampsRequired: ["Bloqueado: el programa ya tiene tarjetas."],
      });
    }
    const program = await tx.loyaltyProgram.update({
      where: { id },
      data: { ...data, startsAt: data.startsAt ?? before.startsAt },
    });
    await audit(tx, actor, {
      businessId,
      action: "program.updated",
      entityType: "program",
      entityId: id,
      metadata: { status: { from: before.status, to: program.status } },
      ip: ctx.ip,
    });
    return program;
  });
}

export async function archiveProgram(actor: StaffActor, businessId: string, programId: string, ctx: RequestContext) {
  assertPermission(actor, "program:manage", businessId);
  const id = parseInput(uuidSchema, programId);
  await withTenant(businessId, async (tx) => {
    const r = await tx.loyaltyProgram.updateMany({ where: { id, businessId, status: { not: "ARCHIVED" } }, data: { status: "ARCHIVED" } });
    if (r.count === 0) throw errors.notFound("El programa");
    await audit(tx, actor, { businessId, action: "program.archived", entityType: "program", entityId: id, ip: ctx.ip });
  });
}

export async function uploadProgramImage(actor: StaffActor, businessId: string, programId: string, file: File, ctx: RequestContext) {
  assertPermission(actor, "program:manage", businessId);
  const id = parseInput(uuidSchema, programId);
  const key = await storeImage(file, businessId, "program");
  const previous = await withTenant(businessId, async (tx) => {
    const p = await tx.loyaltyProgram.findFirst({ where: { id, businessId }, select: { imageKey: true } });
    if (!p) throw errors.notFound("El programa");
    await tx.loyaltyProgram.update({ where: { id }, data: { imageKey: key } });
    await audit(tx, actor, { businessId, action: "program.image_updated", entityType: "program", entityId: id, ip: ctx.ip });
    return p.imageKey;
  }).catch(async (e) => {
    await deleteStoredFile(key);
    throw e;
  });
  await deleteStoredFile(previous);
}

/** Programa público (para la página de registro). Solo si el negocio está ACTIVO. */
export async function getPublicProgram(businessSlug: string, programId: string) {
  const id = uuidSchema.safeParse(programId);
  if (!id.success) return null;
  return withPlatform(async (tx) => {
    const p = await tx.loyaltyProgram.findFirst({
      where: { id: id.data, business: { slug: businessSlug, status: "ACTIVE" }, status: { in: ["ACTIVE"] } },
      select: {
        id: true,
        name: true,
        description: true,
        stampIcon: true,
        stampsRequired: true,
        rewardDescription: true,
        terms: true,
        startsAt: true,
        endsAt: true,
        status: true,
        imageKey: true,
        maxCards: true,
        businessId: true,
        business: { select: { country: true } },
      },
    });
    if (!p) return null;
    const unavailable = programAvailability(p, new Date());
    return { ...p, joinable: unavailable === null, unavailableReason: unavailable };
  });
}

export async function listPublicPrograms(businessId: string) {
  return withTenant(businessId, (tx) =>
    tx.loyaltyProgram.findMany({
      where: { businessId, status: "ACTIVE", startsAt: { lte: new Date() }, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
      select: { id: true, name: true, description: true, stampIcon: true, stampsRequired: true, rewardDescription: true },
      orderBy: { createdAt: "asc" },
    }),
  );
}
