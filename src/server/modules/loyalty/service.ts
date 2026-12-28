import { z } from "zod";
import type { LoyaltyCard, LoyaltyProgram, Reward } from "@/generated/prisma/client";
import { normalizeCardCode } from "@/server/auth/crypto";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { cedulaSchema } from "@/server/lib/cedula";
import { issueCardTx, registerCustomerInPersonTx, withCustomerIdentity } from "@/server/modules/cards/service";
import { emailSchema, personNameSchema } from "@/server/modules/auth/schemas";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { enqueueWalletSync } from "@/server/wallet/outbox";
import { addDays, applyStamp, evaluateStamp, isCardExpired, programAvailability, STAMP_DENIAL_MESSAGE, validateAdjustment, type StampDenial } from "./domain";

/** Clave de idempotencia generada por la pantalla de confirmación (una por intento lógico). */
export const idempotencyKeySchema = z.string().trim().regex(/^[A-Za-z0-9_-]{16,80}$/, "Clave de idempotencia inválida.");

const stampInputSchema = z.object({ cardId: uuidSchema, idempotencyKey: idempotencyKeySchema });
const adjustInputSchema = z.object({
  cardId: uuidSchema,
  delta: z.coerce.number().int(),
  reason: z.string().trim().min(3, "Indica el motivo del ajuste.").max(200),
  idempotencyKey: idempotencyKeySchema,
});
const redeemInputSchema = z.object({ rewardId: uuidSchema, idempotencyKey: idempotencyKeySchema });

/** Bloquea la fila de la tarjeta (serializa sellos/canjes concurrentes sobre la misma tarjeta). */
async function lockCard(tx: Tx, businessId: string, cardId: string): Promise<LoyaltyCard> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM loyalty_cards WHERE id = ${cardId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound("La tarjeta");
  return tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } });
}

async function stampsTodayFor(tx: Tx, cardId: string, timezone: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM stamp_transactions
    WHERE card_id = ${cardId}::uuid AND type = 'STAMP'
      AND created_at >= (date_trunc('day', now() AT TIME ZONE ${timezone}) AT TIME ZONE ${timezone})`;
  return rows[0]?.n ?? 0;
}

/**
 * Cierra el ciclo de una tarjeta (tras canje o vencimiento de la recompensa) según la estrategia
 * del programa. Devuelve la tarjeta nueva si se emitió una.
 */
async function closeCycle(tx: Tx, card: LoyaltyCard, program: LoyaltyProgram, actorUserId: string | null, reason: string) {
  if (program.afterRedeem === "RESET_CYCLE") {
    if (card.stampCount > 0) {
      await tx.stampTransaction.create({
        data: {
          businessId: card.businessId,
          cardId: card.id,
          programId: card.programId,
          type: "CYCLE_RESET",
          delta: -card.stampCount,
          cycle: card.cycle,
          performedById: actorUserId,
          reason,
        },
      });
    }
    await tx.loyaltyCard.update({
      where: { id: card.id },
      data: { stampCount: 0, cycle: { increment: 1 }, version: { increment: 1 } },
    });
    return null;
  }
  // NEW_CARD: la tarjeta queda COMPLETADA y, si el programa sigue abierto, se emite otra.
  await tx.loyaltyCard.update({
    where: { id: card.id },
    data: { status: "COMPLETED", completedAt: new Date(), version: { increment: 1 } },
  });
  if (programAvailability(program, new Date()) === null) {
    return issueCardTx(tx, {
      businessId: card.businessId,
      programId: card.programId,
      profileId: card.profileId,
      cardExpiryDays: program.cardExpiryDays,
    });
  }
  return null;
}

/** Marca como vencida la recompensa disponible si ya pasó su fecha y cierra el ciclo. */
async function expireRewardIfDue(tx: Tx, card: LoyaltyCard, program: LoyaltyProgram, reward: Reward | null) {
  if (!reward || reward.status !== "AVAILABLE" || !reward.expiresAt || reward.expiresAt > new Date()) return { card, reward };
  await tx.reward.update({ where: { id: reward.id }, data: { status: "EXPIRED" } });
  await closeCycle(tx, card, program, null, "Recompensa vencida");
  await enqueueWalletSync(tx, card.businessId, card.id, "reward_expired");
  return { card: await tx.loyaltyCard.findUniqueOrThrow({ where: { id: card.id } }), reward: null };
}

async function expireCardIfDue(tx: Tx, card: LoyaltyCard): Promise<LoyaltyCard> {
  if (!isCardExpired(card, new Date())) return card;
  const updated = await tx.loyaltyCard.update({ where: { id: card.id }, data: { status: "EXPIRED", version: { increment: 1 } } });
  await enqueueWalletSync(tx, card.businessId, card.id, "card_expired");
  return updated;
}

// ───────────────────────── Consulta (escaneo) ─────────────────────────

/** Resultado del escaneo. El QR IDENTIFICA la tarjeta; no autoriza nada por sí solo. */
export async function lookupCard(actor: StaffActor, businessId: string, rawCode: string) {
  assertPermission(actor, "card:read", businessId);
  await enforceRateLimit(`lookup:${actor.userId}`, 120, 60);
  const code = normalizeCardCode(rawCode ?? "");
  if (!code) throw new AppError("VALIDATION", "El código escaneado no es una tarjeta de MiClubCR.");
  const card = await withTenant(businessId, (tx) => tx.loyaltyCard.findFirst({ where: { publicCode: code, businessId }, select: { id: true } }));
  // Tarjeta de otro negocio o inexistente: misma respuesta.
  if (!card) throw errors.notFound("La tarjeta");
  return getCardForStaff(actor, businessId, card.id);
}

export async function getCardForStaff(actor: StaffActor, businessId: string, cardId: string) {
  assertPermission(actor, "card:read", businessId);
  const id = parseInput(uuidSchema, cardId);
  return withTenant(businessId, async (tx) => {
    const exists = await tx.loyaltyCard.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!exists) throw errors.notFound("La tarjeta");
    // Aplica vencimientos pendientes antes de mostrar (con bloqueo para no competir con un sello).
    let card = await lockCard(tx, businessId, id);
    const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: card.programId } });
    card = await expireCardIfDue(tx, card);
    const available = await tx.reward.findFirst({ where: { cardId: id, status: "AVAILABLE" } });
    ({ card } = await expireRewardIfDue(tx, card, program, available));

    const full = await tx.loyaltyCard.findUniqueOrThrow({
      where: { id },
      include: {
        program: { select: { id: true, name: true, stampsRequired: true, stampIcon: true, rewardDescription: true, status: true, afterRedeem: true } },
        profile: { select: { id: true, displayName: true, anonymizedAt: true } },
        rewards: { where: { status: "AVAILABLE" }, select: { id: true, description: true, expiresAt: true } },
        stampTransactions: { orderBy: { createdAt: "desc" }, take: 5, include: { performedBy: { select: { name: true } } } },
      },
    });
    return full;
  });
}

// ───────────────────────── Caja por cédula ─────────────────────────

const cedulaLookupSchema = z.object({ programId: uuidSchema, cedula: cedulaSchema });
const cedulaRegisterSchema = z.object({
  programId: uuidSchema,
  cedula: cedulaSchema,
  name: personNameSchema,
  email: emailSchema,
  phone: z.string().trim().max(30, "Máximo 30 caracteres.").optional().transform((v) => v || undefined),
  acceptTerms: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === "on" || v === "true")
    .refine((v) => v, "Confirma que el cliente aceptó los términos y la política de privacidad."),
});

export type CedulaLookupResult = { status: "found"; card: Awaited<ReturnType<typeof getCardForStaff>> } | { status: "needs_registration" };

/** El programa debe ser de ESTE negocio (uno de otro responde NOT_FOUND, sin revelar su existencia). */
async function assertProgramOfBusiness(tx: Tx, businessId: string, programId: string) {
  const p = await tx.loyaltyProgram.findFirst({ where: { id: programId, businessId }, select: { id: true } });
  if (!p) throw errors.notFound("El programa");
}

/**
 * Tarjeta ACTIVA del perfil en el programa, creándola si no existe. Bloquea el programa (FOR UPDATE) para serializar el
 * control de cupo (maxCards) y verifica disponibilidad, igual que el alta por QR (`joinProgram`).
 */
async function resolveProgramCardTx(tx: Tx, businessId: string, programId: string, profileId: string): Promise<LoyaltyCard> {
  const locked = await tx.$queryRaw<{ id: string; status: string; starts_at: Date; ends_at: Date | null; max_cards: number | null; card_expiry_days: number | null }[]>`
    SELECT id, status, starts_at, ends_at, max_cards, card_expiry_days FROM loyalty_programs WHERE id = ${programId}::uuid FOR UPDATE`;
  const p = locked[0];
  if (!p) throw errors.notFound("El programa");
  if (programAvailability({ status: p.status as never, startsAt: p.starts_at, endsAt: p.ends_at }, new Date())) {
    throw errors.precondition("El programa no está disponible.");
  }
  const existing = await tx.loyaltyCard.findFirst({ where: { programId, profileId, status: "ACTIVE" } });
  if (existing) return existing;
  if (p.max_cards !== null) {
    const issued = await tx.loyaltyCard.count({ where: { programId } });
    if (issued >= p.max_cards) throw errors.precondition("El programa alcanzó el límite de tarjetas.");
  }
  return issueCardTx(tx, { businessId, programId, profileId, cardExpiryDays: p.card_expiry_days });
}

/**
 * Caja: encuentra al cliente por cédula y resuelve su tarjeta ACTIVA del programa (la crea si no la tenía). Si no hay
 * ningún cliente con esa cédula en el negocio, pide registrarlo (`needs_registration`): no se revela nada de él.
 */
export async function findCardByCedula(actor: StaffActor, businessId: string, input: unknown): Promise<CedulaLookupResult> {
  assertPermission(actor, "stamp:create", businessId);
  const { programId, cedula } = parseInput(cedulaLookupSchema, input);
  await enforceRateLimit(`lookup:${actor.userId}`, 120, 60);
  const resolved = await withTenant(businessId, async (tx) => {
    await assertProgramOfBusiness(tx, businessId, programId);
    const profile = await tx.customerBusinessProfile.findFirst({ where: { businessId, cedula, anonymizedAt: null }, select: { id: true } });
    if (!profile) return null;
    return (await resolveProgramCardTx(tx, businessId, programId, profile.id)).id;
  });
  if (!resolved) return { status: "needs_registration" };
  return { status: "found", card: await getCardForStaff(actor, businessId, resolved) };
}

/**
 * Caja: alta del cliente al vuelo (cédula + correo + nombre, con los términos aceptados en persona) y emisión de su
 * tarjeta en el programa, lista para sellar. Reutiliza el registro en el local (`registerCustomerInPersonTx`).
 */
export async function registerAndIssueByCedula(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "stamp:create", businessId);
  const data = parseInput(cedulaRegisterSchema, input);
  await enforceRateLimit(`register-cedula:${actor.userId}`, 40, 60);
  const { security } = await getPlatformSettings();
  const cardId = await withCustomerIdentity(businessId, { email: data.email, cedula: data.cedula }, async (tx, identity) => {
    await assertProgramOfBusiness(tx, businessId, data.programId);
    const { profileId } = await registerCustomerInPersonTx(
      tx,
      actor,
      { businessId, identity, name: data.name, cedula: data.cedula, phone: data.phone, termsVersion: security.termsVersion },
      ctx,
    );
    return (await resolveProgramCardTx(tx, businessId, data.programId, profileId)).id;
  });
  return getCardForStaff(actor, businessId, cardId);
}

const issueCardSchema = z.object({ programId: uuidSchema, profileId: uuidSchema });

/**
 * Inscribe a un cliente ya existente del negocio en un programa (crea su tarjeta ACTIVA), para el botón "Nueva tarjeta"
 * de la ficha del cliente. Si ya tenía una tarjeta activa en ese programa, devuelve esa misma (no duplica). Devuelve la
 * vista de la tarjeta lista para mostrar al personal.
 */
export async function issueCardForProfile(actor: StaffActor, businessId: string, input: unknown) {
  assertPermission(actor, "stamp:create", businessId);
  const { programId, profileId } = parseInput(issueCardSchema, input);
  const cardId = await withTenant(businessId, async (tx) => {
    await assertProgramOfBusiness(tx, businessId, programId);
    const profile = await tx.customerBusinessProfile.findFirst({ where: { id: profileId, businessId, anonymizedAt: null }, select: { id: true } });
    if (!profile) throw errors.notFound("El cliente");
    return (await resolveProgramCardTx(tx, businessId, programId, profile.id)).id;
  });
  return getCardForStaff(actor, businessId, cardId);
}

// ───────────────────────── Sellos ─────────────────────────

export interface StampResult {
  transactionId: string;
  cardId: string;
  stampCount: number;
  stampsRequired: number;
  rewardUnlocked: boolean;
  replayed: boolean;
}

export type StampAttempt = { ok: true; result: StampResult } | { ok: false; denial: StampDenial };

/**
 * Registra un sello. Garantías:
 *  - autorización (stamp:create en ESTE negocio) y RLS,
 *  - tarjeta bloqueada durante la operación (concurrencia),
 *  - idempotencia: la misma clave devuelve el mismo resultado sin duplicar,
 *  - outbox de wallets en la misma transacción.
 */
export async function addStamp(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext): Promise<StampResult> {
  assertPermission(actor, "stamp:create", businessId);
  const { cardId, idempotencyKey } = parseInput(stampInputSchema, input);
  await enforceRateLimit(`stamp:${actor.userId}`, 60, 60);

  return withTenant(businessId, async (tx) => {
    const attempt = await addStampTx(tx, actor, businessId, { cardId, idempotencyKey }, ctx, { onDenial: "throw" });
    // Con onDenial "throw" una negación ya lanzó PRECONDITION_FAILED; esto solo satisface al tipo.
    if (!attempt.ok) throw new AppError("PRECONDITION_FAILED", STAMP_DENIAL_MESSAGE[attempt.denial]);
    return attempt.result;
  });
}

/**
 * Núcleo de addStamp sobre una transacción ya abierta con `withTenant(businessId)`. NO valida permisos,
 * no limita la frecuencia ni abre transacción: lo hace quien llama. Bloquea la tarjeta (FOR UPDATE).
 * Si quien llama ya tiene otras filas bloqueadas, debe hacerlo siempre en el mismo orden (p. ej. cita → tarjeta).
 *
 * `onDenial: "throw"` (por defecto, comportamiento de addStamp) lanza PRECONDITION_FAILED;
 * `"return"` devuelve la negación sin abortar la transacción (el sello al completar una cita no debe
 * deshacer la asistencia). Los vencimientos aplicados antes de evaluar quedan guardados en ese caso.
 * `appointmentId` solo se anota en la auditoría.
 */
export async function addStampTx(
  tx: Tx,
  actor: StaffActor,
  businessId: string,
  input: { cardId: string; idempotencyKey: string; appointmentId?: string },
  ctx: RequestContext,
  opts: { onDenial: "throw" | "return" } = { onDenial: "throw" },
): Promise<StampAttempt> {
  const { cardId, idempotencyKey } = input;
  let card = await lockCard(tx, businessId, cardId);
  const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: card.programId } });

  // Idempotencia (con la tarjeta ya bloqueada, un reintento concurrente ve la transacción confirmada).
  const previous = await tx.stampTransaction.findUnique({
    where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
  });
  if (previous) {
    if (previous.cardId !== cardId || previous.type !== "STAMP") throw errors.conflict("Clave de operación reutilizada.");
    return {
      ok: true,
      result: {
        transactionId: previous.id,
        cardId,
        stampCount: card.stampCount,
        stampsRequired: program.stampsRequired,
        rewardUnlocked: false,
        replayed: true,
      },
    };
  }

  card = await expireCardIfDue(tx, card);
  const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, settings: true } });
  let available = await tx.reward.findFirst({ where: { cardId, status: "AVAILABLE" } });
  ({ card, reward: available } = await expireRewardIfDue(tx, card, program, available));

  const denial = evaluateStamp(card, program, {
    now: new Date(),
    cooldownSeconds: business.settings?.stampCooldownSeconds ?? 60,
    stampsToday: program.maxStampsPerDay !== null ? await stampsTodayFor(tx, cardId, business.timezone) : 0,
    hasAvailableReward: available !== null,
  });
  if (denial) {
    if (opts.onDenial === "return") return { ok: false, denial };
    throw new AppError("PRECONDITION_FAILED", STAMP_DENIAL_MESSAGE[denial]);
  }

  const next = applyStamp(card.stampCount, program.stampsRequired);
  const now = new Date();
  const txRow = await tx.stampTransaction.create({
    data: {
      businessId,
      cardId,
      programId: card.programId,
      type: "STAMP",
      delta: 1,
      cycle: card.cycle,
      performedById: actor.userId,
      idempotencyKey,
    },
  });
  await tx.loyaltyCard.update({
    where: { id: cardId },
    data: {
      stampCount: next.stampCount,
      version: { increment: 1 },
      lastStampAt: now,
      // Vencimiento por inactividad: se renueva con cada visita.
      expiresAt: addDays(now, program.cardExpiryDays),
    },
  });
  if (next.completes) {
    await tx.reward.create({
      data: {
        businessId,
        cardId,
        programId: card.programId,
        cycle: card.cycle,
        description: program.rewardDescription,
        expiresAt: addDays(now, program.rewardExpiryDays),
      },
    });
  }
  await enqueueWalletSync(tx, businessId, cardId, next.completes ? "reward_unlocked" : "stamp_added");
  await audit(tx, actor, {
    businessId,
    action: "stamp.added",
    entityType: "card",
    entityId: cardId,
    metadata: {
      transactionId: txRow.id,
      stampCount: next.stampCount,
      rewardUnlocked: next.completes,
      ...(input.appointmentId ? { appointmentId: input.appointmentId } : {}),
    },
    ip: ctx.ip,
  });
  logger.info({ businessId, cardId, stampCount: next.stampCount }, "stamp.added");
  return {
    ok: true,
    result: {
      transactionId: txRow.id,
      cardId,
      stampCount: next.stampCount,
      stampsRequired: program.stampsRequired,
      rewardUnlocked: next.completes,
      replayed: false,
    },
  };
}

/** Corrección manual (propietario/administrador), con motivo obligatorio y auditada. */
export async function adjustStamps(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "stamp:adjust", businessId);
  const { cardId, delta, reason, idempotencyKey } = parseInput(adjustInputSchema, input);

  return withTenant(businessId, async (tx) => {
    const card = await lockCard(tx, businessId, cardId);
    const previous = await tx.stampTransaction.findUnique({ where: { businessId_idempotencyKey: { businessId, idempotencyKey } } });
    if (previous) return { stampCount: card.stampCount, replayed: true };
    if (card.status !== "ACTIVE") throw errors.precondition("Solo se pueden ajustar tarjetas activas.");
    const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: card.programId } });
    const available = await tx.reward.findFirst({ where: { cardId, status: "AVAILABLE" } });
    if (available) throw errors.precondition("La tarjeta tiene una recompensa pendiente de canje.");
    const problem = validateAdjustment(card.stampCount, delta, program.stampsRequired);
    if (problem) throw new AppError("VALIDATION", problem, { delta: [problem] });

    const stampCount = card.stampCount + delta;
    await tx.stampTransaction.create({
      data: { businessId, cardId, programId: card.programId, type: "ADJUSTMENT", delta, cycle: card.cycle, performedById: actor.userId, reason, idempotencyKey },
    });
    await tx.loyaltyCard.update({ where: { id: cardId }, data: { stampCount, version: { increment: 1 } } });
    if (stampCount >= program.stampsRequired) {
      await tx.reward.create({
        data: { businessId, cardId, programId: card.programId, cycle: card.cycle, description: program.rewardDescription, expiresAt: addDays(new Date(), program.rewardExpiryDays) },
      });
    }
    await enqueueWalletSync(tx, businessId, cardId, "stamp_adjusted");
    await audit(tx, actor, { businessId, action: "stamp.adjusted", entityType: "card", entityId: cardId, metadata: { delta, reason, stampCount }, ip: ctx.ip });
    return { stampCount, replayed: false };
  });
}

// ───────────────────────── Recompensas ─────────────────────────

export interface RedeemResult {
  rewardId: string;
  cardId: string;
  newCardId: string | null;
  replayed: boolean;
}

/** Canje atómico: tarjeta y recompensa bloqueadas; una recompensa solo se canjea una vez. */
export async function redeemReward(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext): Promise<RedeemResult> {
  assertPermission(actor, "reward:redeem", businessId);
  const { rewardId, idempotencyKey } = parseInput(redeemInputSchema, input);
  await enforceRateLimit(`redeem:${actor.userId}`, 30, 60);

  return withTenant(businessId, async (tx) => {
    const ref = await tx.reward.findFirst({ where: { id: rewardId, businessId }, select: { cardId: true } });
    if (!ref) throw errors.notFound("La recompensa");
    let card = await lockCard(tx, businessId, ref.cardId);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM rewards WHERE id = ${rewardId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw errors.notFound("La recompensa");
    let reward = await tx.reward.findUniqueOrThrow({ where: { id: rewardId } });

    if (reward.status === "REDEEMED") {
      if (reward.idempotencyKey === idempotencyKey) {
        return { rewardId, cardId: card.id, newCardId: null, replayed: true };
      }
      throw errors.conflict("Esta recompensa ya fue canjeada.");
    }
    const program = await tx.loyaltyProgram.findUniqueOrThrow({ where: { id: card.programId } });
    const expired = await expireRewardIfDue(tx, card, program, reward);
    if (!expired.reward) throw errors.precondition("La recompensa venció.");
    if (reward.status !== "AVAILABLE") throw errors.precondition("La recompensa no está disponible.");
    if (card.status === "REVOKED") throw errors.precondition("La tarjeta fue revocada.");

    reward = await tx.reward.update({
      where: { id: rewardId },
      data: { status: "REDEEMED", redeemedAt: new Date(), redeemedById: actor.userId, idempotencyKey },
    });
    card = await tx.loyaltyCard.findUniqueOrThrow({ where: { id: card.id } });
    const newCard = await closeCycle(tx, card, program, actor.userId, "Recompensa canjeada");
    await enqueueWalletSync(tx, businessId, card.id, "reward_redeemed");
    await audit(tx, actor, {
      businessId,
      action: "reward.redeemed",
      entityType: "reward",
      entityId: rewardId,
      metadata: { cardId: card.id, cycle: reward.cycle, strategy: program.afterRedeem, newCardId: newCard?.id ?? null },
      ip: ctx.ip,
    });
    logger.info({ businessId, cardId: card.id, rewardId }, "reward.redeemed");
    return { rewardId, cardId: card.id, newCardId: newCard?.id ?? null, replayed: false };
  });
}
