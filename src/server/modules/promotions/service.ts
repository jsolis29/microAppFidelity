/**
 * Promociones (INC-08: PRO-01, PRO-02, PRO-03). Lectura con `promotion:read`; crear, editar, cambiar de estado y
 * duplicar con `promotion:manage`. Una promoción de otro negocio responde NOT_FOUND (RLS + filtro por negocio).
 * Se auditan creación, edición, activación, pausa, reanudación, fin y duplicado (PRO-RN-28).
 */
import type { Promotion } from "@/generated/prisma/client";
import { t } from "@/i18n";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { localDayBounds, todayIn, utcToZoned } from "@/server/modules/barbershop/scheduling";
import {
  availableTransitions,
  benefitLabel,
  checkTransition,
  duplicateDates,
  duplicateName,
  editMode,
  effectiveStatus,
  EFFECTIVE_STATUS_ORDER,
  isEndsAtExtension,
  isPastEnd,
  nextLiveEndsAt,
  type TransitionProblem,
} from "./domain";
import { promotionDraftSchema, promotionLiveSchema, promotionTransitionSchema } from "./schemas";

const e = t.promotions.errors;
const NOT_FOUND = () => errors.notFound("La promoción");
const fieldError = (field: string, message: string) => new AppError("VALIDATION", message, { [field]: [message] });

const AUDIT_ACTION: Record<string, string> = {
  "DRAFT>ACTIVE": "promotion.activated",
  "ACTIVE>PAUSED": "promotion.paused",
  "PAUSED>ACTIVE": "promotion.resumed",
  "ACTIVE>ENDED": "promotion.ended",
  "PAUSED>ENDED": "promotion.ended",
};

async function businessInfo(tx: Tx, businessId: string) {
  return tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, currency: true } });
}

/** Bloquea la fila (FOR UPDATE) para que dos cambios simultáneos no se pisen. */
async function lockPromotion(tx: Tx, businessId: string, id: string): Promise<Promotion> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM promotions WHERE id = ${id}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw NOT_FOUND();
  return tx.promotion.findUniqueOrThrow({ where: { id } });
}

/** Día de calendario → instantes: inicio del primer día y fin exclusivo (inicio del día siguiente al último). */
function toStartsAt(date: string, timezone: string): Date {
  return localDayBounds(date, timezone).start;
}
function toEndsAt(date: string | null, timezone: string): Date | null {
  return date === null ? null : localDayBounds(date, timezone).end;
}
/** Inverso para los formularios: último día incluido de la vigencia. */
export function lastDayOf(endsAt: Date | null, timezone: string): string | null {
  return endsAt === null ? null : utcToZoned(new Date(endsAt.getTime() - 1), timezone).date;
}

function transitionError(problem: TransitionProblem): AppError {
  if (problem === "ALREADY_ENDED") return errors.precondition(e.alreadyEnded);
  if (problem === "END_IN_PAST") return errors.precondition(e.activateEndInPast);
  return errors.precondition(e.notAllowed);
}

function present(p: Promotion, currency: string, timezone: string, now: Date) {
  return {
    ...p,
    effectiveStatus: effectiveStatus(p, now),
    benefitLabel: benefitLabel(p, currency),
    startDate: utcToZoned(p.startsAt, timezone).date,
    endDate: lastDayOf(p.endsAt, timezone),
    editMode: editMode(p, now),
    transitions: availableTransitions(p, now),
    /** El fin ya pasó (en un DRAFT explica por qué no se ofrece "Activar"). */
    endPassed: isPastEnd(p, now),
  };
}

export type PromotionView = ReturnType<typeof present>;

export async function listPromotions(actor: StaffActor, businessId: string, now: Date = new Date()) {
  assertPermission(actor, "promotion:read", businessId);
  return withTenant(businessId, async (tx) => {
    const { currency, timezone } = await businessInfo(tx, businessId);
    const rows = await tx.promotion.findMany({ where: { businessId }, orderBy: [{ createdAt: "desc" }] });
    const items = rows
      .map((p) => present(p, currency, timezone, now))
      .sort((a, b) => EFFECTIVE_STATUS_ORDER[a.effectiveStatus] - EFFECTIVE_STATUS_ORDER[b.effectiveStatus]);
    return { currency, timezone, today: todayIn(timezone, now), items };
  });
}

export async function getPromotion(actor: StaffActor, businessId: string, promotionId: string, now: Date = new Date()) {
  assertPermission(actor, "promotion:read", businessId);
  const id = parseInput(uuidSchema, promotionId);
  return withTenant(businessId, async (tx) => {
    const { currency, timezone } = await businessInfo(tx, businessId);
    const p = await tx.promotion.findFirst({ where: { id, businessId } });
    if (!p) throw NOT_FOUND();
    return { currency, timezone, today: todayIn(timezone, now), promotion: present(p, currency, timezone, now) };
  });
}

/** Datos del formulario para el alta (moneda y hoy en la zona del negocio). */
export async function getPromotionFormSetup(actor: StaffActor, businessId: string, now: Date = new Date()) {
  assertPermission(actor, "promotion:manage", businessId);
  return withTenant(businessId, async (tx) => {
    const { currency, timezone } = await businessInfo(tx, businessId);
    return { currency, timezone, today: todayIn(timezone, now) };
  });
}

/** PRO-01: crea un borrador. La fecha de fin no puede haber pasado. */
export async function createPromotion(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "promotion:manage", businessId);
  const d = parseInput(promotionDraftSchema, input);
  return withTenant(businessId, async (tx) => {
    const { timezone } = await businessInfo(tx, businessId);
    const endsAt = toEndsAt(d.endDate, timezone);
    if (endsAt && endsAt <= now) throw fieldError("endDate", e.endInPast);
    const { startDate: _s, endDate: _e, ...data } = d;
    const p = await tx.promotion.create({
      data: { ...data, businessId, startsAt: toStartsAt(d.startDate, timezone), endsAt, status: "DRAFT", createdById: actor.userId },
    });
    await audit(tx, actor, {
      businessId,
      action: "promotion.created",
      entityType: "promotion",
      entityId: p.id,
      metadata: { template: p.template, benefitType: p.benefitType },
      ip: ctx.ip,
    });
    return p;
  });
}

/**
 * PRO-RN-01: un DRAFT se edita completo; ACTIVE o PAUSED solo descripción, condiciones y fin (solo extender);
 * una finalizada (también por fecha) no se edita.
 */
export async function updatePromotion(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  input: unknown,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const id = parseInput(uuidSchema, promotionId);
  return withTenant(businessId, async (tx) => {
    const before = await lockPromotion(tx, businessId, id);
    const { timezone } = await businessInfo(tx, businessId);
    const mode = editMode(before, now);
    if (mode === "NONE") throw errors.precondition(e.notEditable);

    let updated: Promotion;
    if (mode === "ALL") {
      const d = parseInput(promotionDraftSchema, input);
      const endsAt = toEndsAt(d.endDate, timezone);
      if (endsAt && endsAt <= now) throw fieldError("endDate", e.endInPast);
      const { startDate: _s, endDate: _e, ...data } = d;
      updated = await tx.promotion.update({ where: { id }, data: { ...data, startsAt: toStartsAt(d.startDate, timezone), endsAt } });
    } else {
      const d = parseInput(promotionLiveSchema, input);
      // B-1: vacío u omitido conserva el fin; quitarlo solo con `noEnd`. `undefined` en description/terms = conservar.
      const endsAt = nextLiveEndsAt(before.endsAt, toEndsAt(d.endDate, timezone), d.noEnd);
      if (!isEndsAtExtension(before.endsAt, endsAt)) throw fieldError("endDate", e.endOnlyExtend);
      updated = await tx.promotion.update({
        where: { id },
        data: { description: d.description, terms: d.terms, endsAt },
      });
    }
    const endsAtChanged = (before.endsAt?.getTime() ?? null) !== (updated.endsAt?.getTime() ?? null);
    await audit(tx, actor, {
      businessId,
      action: "promotion.updated",
      entityType: "promotion",
      entityId: id,
      metadata: {
        mode,
        status: before.status,
        ...(endsAtChanged ? { endsAt: { from: before.endsAt?.toISOString() ?? null, to: updated.endsAt?.toISOString() ?? null } } : {}),
      },
      ip: ctx.ip,
    });
    return updated;
  });
}

/** PRO-02: activar, pausar, reanudar y finalizar. Repetir el mismo estado no hace nada (doble clic). */
export async function changePromotionStatus(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  input: unknown,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const id = parseInput(uuidSchema, promotionId);
  const { to } = parseInput(promotionTransitionSchema, input);
  return withTenant(businessId, async (tx) => {
    const before = await lockPromotion(tx, businessId, id);
    if (before.status === to) return before;
    const problem = checkTransition(before, to, now);
    if (problem) throw transitionError(problem);
    const updated = await tx.promotion.update({ where: { id }, data: { status: to } });
    await audit(tx, actor, {
      businessId,
      action: AUDIT_ACTION[`${before.status}>${to}`]!,
      entityType: "promotion",
      entityId: id,
      metadata: { from: before.status, to },
      ip: ctx.ip,
    });
    return updated;
  });
}

/** PRO-RN-01: copia cualquier promoción (típicamente una finalizada) como un borrador nuevo. */
export async function duplicatePromotion(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const id = parseInput(uuidSchema, promotionId);
  return withTenant(businessId, async (tx) => {
    const src = await tx.promotion.findFirst({ where: { id, businessId } });
    if (!src) throw NOT_FOUND();
    const { timezone } = await businessInfo(tx, businessId);
    const dates = duplicateDates(src, localDayBounds(todayIn(timezone, now), timezone).start);
    const copy = await tx.promotion.create({
      data: {
        businessId,
        name: duplicateName(src.name),
        description: src.description,
        benefitType: src.benefitType,
        benefitValue: src.benefitValue,
        benefitText: src.benefitText,
        terms: src.terms,
        template: src.template,
        status: "DRAFT",
        createdById: actor.userId,
        ...dates,
      },
    });
    await audit(tx, actor, {
      businessId,
      action: "promotion.duplicated",
      entityType: "promotion",
      entityId: copy.id,
      metadata: { sourceId: src.id },
      ip: ctx.ip,
    });
    return copy;
  });
}

