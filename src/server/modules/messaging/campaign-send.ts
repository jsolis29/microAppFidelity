/**
 * Envío manual asistido por wa.me (INC-11: PRO-08, PRO-09, PRO-10, PRO-14; PRO-RN-03, 05, 14 a 19, 25 a 29).
 *
 * - Preparar (`prepareCampaign`) congela la lista (`campaign_recipients`, PENDING) con el mensaje ya renderizado
 *   (snapshot, PRO-RN-06). Orden (revisión de INC-10, N-2): promoción FOR UPDATE + `canPrepareCampaign`; campaña
 *   FOR UPDATE (DRAFT); revalidar el borrador con el contexto actual (N-1); segmento y contactables recalculados en la
 *   misma transacción (precedencia y desglose de INC-09, frecuencia por número y por perfil, deduplicación); tope de 100.
 * - Cada acción sobre un destinatario es individual (no hay "marcar todos", PRO-RN-16) y bloquea en este orden:
 *   promoción (FOR SHARE: pausar, que toma FOR UPDATE, espera), campaña (FOR SHARE) y destinatario (FOR UPDATE).
 * - Pausar o finalizar la promoción bloquea ABRIR; lo ya abierto se puede confirmar o saltar (revisión PO B-1).
 * - "Abrir" revalida consentimiento, teléfono, lista y frecuencia con `exclusionReasonOf` (PRO-RN-18, INC-09 N-6) y la
 *   promoción con `canPrepareCampaign` (INC-08 N-6). Abrir no es enviar (PRO-RN-15).
 * - Las horas se toman de la BASE (`clock_timestamp()`, después de los bloqueos): las marcas las escribe la base y la
 *   ventana para deshacer se compara con ellas. Nunca el reloj de Node.
 * - Permisos: `campaign:send` (OWNER y MANAGER) para preparar, abrir, marcar, saltar, deshacer y cerrar, y para ver los
 *   destinatarios (nombres y números enmascarados). Las métricas solas, con `promotion:read`.
 * - Auditoría sin el número ni el texto del mensaje (PRO-RN-28).
 */
import type { CampaignRecipient, CampaignRecipientExclusion, Promotion } from "@/generated/prisma/client";
import { es } from "@/i18n/es";
import { assertPermission, can, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { canPrepareCampaign, effectiveStatus } from "@/server/modules/promotions/domain";
import { businessInfo, campaignSegmentInput, promotionContext, revalidateCampaignDraftTx } from "./campaigns";
import { renderMessage, waMeUrl } from "./composer-domain";
import { dbClockTx, profileMemberTx, reachContextTx, segmentReachTx } from "./segments";
import { exclusionReasonOf, firstName, type SegmentInput } from "./segments-domain";
import {
  campaignMetrics,
  canApply,
  isQuietHours,
  maskPhone,
  MAX_RECIPIENTS_PER_CAMPAIGN,
  undoDeadline,
  undoProblem,
  undoTarget,
  type RecipientCounts,
  type RecipientStatus,
} from "./send-domain";

const se = es.send.errors;
const CAMPAIGN_NOT_FOUND = () => errors.notFound(se.notFound);
const RECIPIENT_NOT_FOUND = () => errors.notFound(se.recipientNotFound);

/** Hora de la base en este momento (no la del inicio de la transacción): se pide después de tomar los bloqueos. */
const dbClock = dbClockTx;

/** Mensaje de PRO-RN-03 cuando la promoción ya no admite abrir ni marcar. */
function promotionBlocked(p: Promotion, now: Date): AppError {
  const status = effectiveStatus(p, now);
  if (status === "PAUSED") return errors.precondition(se.promotionPaused);
  if (status === "ENDED") return errors.precondition(se.promotionEnded);
  return errors.precondition(se.promotionNotActive);
}

async function lockPromotion(tx: Tx, businessId: string, promotionId: string, mode: "UPDATE" | "SHARE"): Promise<Promotion> {
  const rows =
    mode === "UPDATE"
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM promotions WHERE id = ${promotionId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM promotions WHERE id = ${promotionId}::uuid AND business_id = ${businessId}::uuid FOR SHARE`;
  if (rows.length === 0) throw CAMPAIGN_NOT_FOUND();
  return tx.promotion.findUniqueOrThrow({ where: { id: promotionId } });
}

async function lockCampaign(tx: Tx, businessId: string, campaignId: string, mode: "UPDATE" | "SHARE") {
  const rows =
    mode === "UPDATE"
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM campaigns WHERE id = ${campaignId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM campaigns WHERE id = ${campaignId}::uuid AND business_id = ${businessId}::uuid FOR SHARE`;
  if (rows.length === 0) throw CAMPAIGN_NOT_FOUND();
  return tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
}

async function countsTx(tx: Tx, campaignId: string): Promise<{ counts: RecipientCounts; openedEver: number }> {
  const groups = await tx.campaignRecipient.groupBy({ by: ["status"], where: { campaignId }, _count: { _all: true } });
  const counts: RecipientCounts = { PENDING: 0, OPENED: 0, MARKED_SENT: 0, SKIPPED: 0, EXCLUDED: 0 };
  for (const g of groups) counts[g.status] = g._count._all;
  const openedEver = await tx.campaignRecipient.count({ where: { campaignId, openedAt: { not: null } } });
  return { counts, openedEver };
}

// ───────────────────────── Preparar (PRO-08, PRO-RN-14) ─────────────────────────

export interface PrepareResult {
  /** true si la campaña ya estaba preparada: no se crea nada (idempotente). */
  alreadyPrepared: boolean;
  prepared: number;
  /** Datos del cálculo (solo al preparar ahora). */
  segment?: number;
  contactables?: number;
  /** Contactables que quedaron fuera por el tope de 100. */
  leftOut?: number;
  excluded?: Record<string, number>;
}

/**
 * Prepara el envío de un borrador: congela los destinatarios (PENDING) con su mensaje y pasa la campaña a PREPARED.
 * Idempotente: si ya está preparada devuelve `alreadyPrepared` sin crear nada ni auditar.
 */
export async function prepareCampaign(actor: StaffActor, businessId: string, campaignId: string, ctx: RequestContext): Promise<PrepareResult> {
  assertPermission(actor, "campaign:send", businessId);
  const cid = parseInput(uuidSchema, campaignId);
  return withTenant(businessId, async (tx) => {
    const head = await tx.campaign.findFirst({ where: { id: cid, businessId }, select: { promotionId: true } });
    if (!head) throw CAMPAIGN_NOT_FOUND();
    // 1. Promoción bloqueada y vigente (PRO-RN-03, INC-08 N-6).
    const p = await lockPromotion(tx, businessId, head.promotionId, "UPDATE");
    // 2. Campaña bloqueada: dos "Preparar" simultáneos se ordenan aquí y el segundo ve PREPARED.
    const c = await lockCampaign(tx, businessId, cid, "UPDATE");
    const now = await dbClock(tx);
    if (c.status === "PREPARED") {
      return { alreadyPrepared: true, prepared: await tx.campaignRecipient.count({ where: { campaignId: cid } }) };
    }
    if (c.status !== "DRAFT") throw errors.precondition(se.closed);
    if (!canPrepareCampaign(p, now)) throw promotionBlocked(p, now);

    // 3. El borrador con el contexto actual (INC-10 N-1): fin extendido o quitado, negocio renombrado.
    const problem = await revalidateCampaignDraftTx(tx, businessId, c, p);
    if (problem) throw new AppError("VALIDATION", problem, { messageTemplate: [problem] });
    let segment: SegmentInput;
    try {
      segment = campaignSegmentInput(c);
    } catch {
      throw new AppError("VALIDATION", es.segments.errors.segmentInvalid, { segment: [es.segments.errors.segmentInvalid] });
    }

    // 4. Segmento y contactables en vivo, en esta transacción (precedencia de INC-09; frecuencia con envíos reales).
    const reach = await segmentReachTx(tx, businessId, segment, now);
    if (reach.contactables === 0) throw errors.precondition(se.noContactables);
    // 5. Tope de 100 (PRO-RN-14): los perfiles más recientes primero, el mismo orden de la deduplicación.
    const chosen = reach.contactableProfileIds.slice(0, MAX_RECIPIENTS_PER_CAMPAIGN);
    const leftOut = reach.contactables - chosen.length;

    // 6. Mensaje de cada destinatario con su primer nombre (snapshot, PRO-RN-06).
    const pctx = promotionContext(p, await businessInfo(tx, businessId));
    const profiles = await tx.customerBusinessProfile.findMany({
      where: { id: { in: chosen }, businessId },
      select: { id: true, displayName: true, phoneE164: true },
    });
    const byId = new Map(profiles.map((x) => [x.id, x]));
    const data = chosen.map((profileId) => {
      const pr = byId.get(profileId);
      if (!pr?.phoneE164) throw errors.conflict(se.notPrepared);
      const r = renderMessage(c.messageTemplate, { ...pctx, customerName: pr.displayName });
      if (!r.ok) throw new AppError("VALIDATION", se.notPrepared);
      return { businessId, campaignId: cid, profileId, phoneE164: pr.phoneE164, renderedMessage: r.text };
    });
    await tx.campaignRecipient.createMany({ data });
    await tx.campaign.update({ where: { id: cid }, data: { status: "PREPARED", preparedAt: now, preparedById: actor.userId } });
    await audit(tx, actor, {
      businessId,
      action: "campaign.prepared",
      entityType: "campaign",
      entityId: cid,
      // Solo conteos (PRO-RN-28): ni números ni nombres ni el mensaje.
      metadata: {
        promotionId: p.id,
        segment: c.segment,
        segmentTotal: reach.segment,
        contactables: reach.contactables,
        prepared: data.length,
        leftOut,
        excluded: reach.excluded,
      },
      ip: ctx.ip,
    });
    return { alreadyPrepared: false, prepared: data.length, segment: reach.segment, contactables: reach.contactables, leftOut, excluded: reach.excluded };
  });
}

// ───────────────────────── Acciones por destinatario (PRO-09) ─────────────────────────

/** Bloquea promoción (FOR SHARE), campaña (FOR SHARE) y destinatario (FOR UPDATE), en ese orden. */
async function lockRecipient(tx: Tx, businessId: string, recipientId: string) {
  const head = await tx.campaignRecipient.findFirst({
    where: { id: recipientId, businessId },
    select: { campaignId: true, campaign: { select: { promotionId: true } } },
  });
  if (!head) throw RECIPIENT_NOT_FOUND();
  const promotion = await lockPromotion(tx, businessId, head.campaign.promotionId, "SHARE");
  const campaign = await lockCampaign(tx, businessId, head.campaignId, "SHARE");
  await tx.$queryRaw`SELECT id FROM campaign_recipients WHERE id = ${recipientId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  const recipient = await tx.campaignRecipient.findUniqueOrThrow({ where: { id: recipientId } });
  const now = await dbClock(tx);
  if (campaign.status === "CLOSED") throw errors.precondition(se.closed);
  if (campaign.status !== "PREPARED") throw errors.precondition(se.notPrepared);
  return { promotion, campaign, recipient, now };
}

function recipientAudit(r: CampaignRecipient, extra: Record<string, string | null> = {}) {
  // Sin el número ni el mensaje: el perfil y la campaña bastan para la trazabilidad.
  return { campaignId: r.campaignId, profileId: r.profileId, ...extra };
}

/** Motivo para excluir al destinatario ahora (PRO-RN-18), con los mismos motivos del desglose de INC-09. */
async function recheckTx(tx: Tx, businessId: string, r: CampaignRecipient, now: Date): Promise<CampaignRecipientExclusion | null> {
  const member = await profileMemberTx(tx, businessId, r.profileId);
  if (!member || member.anonymized || r.redactedAt || !r.phoneE164) return "ANONYMIZED";
  // Su propia fila (OPENED al "Abrir de nuevo") no lo excluye (revisión PO B-2).
  const reason = exclusionReasonOf(member, await reachContextTx(tx, businessId, [member], now, undefined, r.id));
  if (reason) return reason;
  // El número preparado tiene que seguir siendo el del cliente (y el consentido).
  return member.phoneE164 === r.phoneE164 ? null : "INVALID_PHONE";
}

export type OpenResult =
  | { opened: true; url: string; firstTime: boolean }
  | { opened: false; excludedReason: CampaignRecipientExclusion; message: string };

/**
 * "Abrir WhatsApp" (PRO-RN-15, PRO-RN-18, CA-PRO-08). Revalida la promoción y al cliente; si ya no es contactable,
 * queda EXCLUDED (auditado) y no se devuelve enlace. Si sigue, queda OPENED (la hora solo la primera vez) y se
 * devuelve el enlace de wa.me con el mensaje preparado.
 */
export async function openRecipient(actor: StaffActor, businessId: string, recipientId: string, ctx: RequestContext): Promise<OpenResult> {
  assertPermission(actor, "campaign:send", businessId);
  const rid = parseInput(uuidSchema, recipientId);
  return withTenant(businessId, async (tx) => {
    const { promotion, recipient: r, now } = await lockRecipient(tx, businessId, rid);
    if (!canApply("OPEN", r.status)) throw errors.precondition(se.openNotAllowed);
    if (!canPrepareCampaign(promotion, now)) throw promotionBlocked(promotion, now);

    const reason = await recheckTx(tx, businessId, r, now);
    if (reason) {
      // No se lanza un error: la exclusión tiene que quedar guardada (un error desharía la transacción).
      await tx.campaignRecipient.update({ where: { id: rid }, data: { status: "EXCLUDED", excludedAt: now, excludedReason: reason } });
      await audit(tx, actor, {
        businessId,
        action: "campaign_recipient.excluded",
        entityType: "campaign_recipient",
        entityId: rid,
        metadata: recipientAudit(r, { reason, from: r.status }),
        ip: ctx.ip,
      });
      return { opened: false, excludedReason: reason, message: es.send.excludedReason[reason] };
    }

    const firstTime = r.status === "PENDING";
    if (firstTime) {
      await tx.campaignRecipient.update({ where: { id: rid }, data: { status: "OPENED", openedAt: now } });
      await audit(tx, actor, {
        businessId,
        action: "campaign_recipient.opened",
        entityType: "campaign_recipient",
        entityId: rid,
        metadata: recipientAudit(r),
        ip: ctx.ip,
      });
    }
    return { opened: true, url: waMeUrl(r.phoneE164!, r.renderedMessage!), firstTime };
  });
}

/**
 * "Lo envié" (CA-PRO-06, PRO-RN-17): solo desde OPENED. No exige la promoción vigente (revisión PO B-1): un chat ya
 * abierto pudo enviarse antes de pausar o finalizar, y ese envío real tiene que poder registrarse. Repetirlo no cambia nada.
 */
export async function markRecipientSent(actor: StaffActor, businessId: string, recipientId: string, ctx: RequestContext) {
  assertPermission(actor, "campaign:send", businessId);
  const rid = parseInput(uuidSchema, recipientId);
  return withTenant(businessId, async (tx) => {
    const { recipient: r, now } = await lockRecipient(tx, businessId, rid);
    if (r.status === "MARKED_SENT") return { changed: false };
    if (!canApply("MARK_SENT", r.status)) throw errors.precondition(se.markNeedsOpen);
    await tx.campaignRecipient.update({ where: { id: rid }, data: { status: "MARKED_SENT", markedSentAt: now, markedById: actor.userId } });
    await audit(tx, actor, {
      businessId,
      action: "campaign_recipient.marked_sent",
      entityType: "campaign_recipient",
      entityId: rid,
      metadata: recipientAudit(r),
      ip: ctx.ip,
    });
    return { changed: true };
  });
}

/** "Saltar": desde PENDING u OPENED. Repetirlo no cambia nada. No contacta a nadie: se permite con la promoción en pausa. */
export async function skipRecipient(actor: StaffActor, businessId: string, recipientId: string, ctx: RequestContext) {
  assertPermission(actor, "campaign:send", businessId);
  const rid = parseInput(uuidSchema, recipientId);
  return withTenant(businessId, async (tx) => {
    const { recipient: r, now } = await lockRecipient(tx, businessId, rid);
    if (r.status === "SKIPPED") return { changed: false };
    if (!canApply("SKIP", r.status)) throw errors.precondition(se.skipNotAllowed);
    await tx.campaignRecipient.update({ where: { id: rid }, data: { status: "SKIPPED", skippedAt: now, skippedById: actor.userId } });
    await audit(tx, actor, {
      businessId,
      action: "campaign_recipient.skipped",
      entityType: "campaign_recipient",
      entityId: rid,
      metadata: recipientAudit(r, { from: r.status }),
      ip: ctx.ip,
    });
    return { changed: true };
  });
}

/**
 * Deshacer "Lo envié" o "Saltar" en los 10 minutos siguientes (PRO-RN-16), medidos con la hora de la base. Vuelve al
 * estado anterior: OPENED (o PENDING si se saltó sin abrir). Corregir un error no contacta a nadie: se permite en pausa.
 */
export async function undoRecipient(actor: StaffActor, businessId: string, recipientId: string, ctx: RequestContext) {
  assertPermission(actor, "campaign:send", businessId);
  const rid = parseInput(uuidSchema, recipientId);
  return withTenant(businessId, async (tx) => {
    const { recipient: r, now } = await lockRecipient(tx, businessId, rid);
    const problem = undoProblem(r, now);
    if (problem === "NOT_UNDOABLE") throw errors.precondition(se.notUndoable);
    if (problem === "WINDOW_CLOSED") throw errors.precondition(se.undoWindowClosed);
    const to = undoTarget(r);
    await tx.campaignRecipient.update({
      where: { id: rid },
      data: { status: to, markedSentAt: null, markedById: null, skippedAt: null, skippedById: null },
    });
    await audit(tx, actor, {
      businessId,
      action: "campaign_recipient.undone",
      entityType: "campaign_recipient",
      entityId: rid,
      metadata: recipientAudit(r, { from: r.status, to }),
      ip: ctx.ip,
    });
    return { status: to };
  });
}

/** Cierra una campaña preparada (opcional). Repetirlo no cambia nada. */
export async function closeCampaign(actor: StaffActor, businessId: string, campaignId: string, ctx: RequestContext) {
  assertPermission(actor, "campaign:send", businessId);
  const cid = parseInput(uuidSchema, campaignId);
  return withTenant(businessId, async (tx) => {
    const c = await lockCampaign(tx, businessId, cid, "UPDATE");
    if (c.status === "CLOSED") return { changed: false };
    if (c.status !== "PREPARED") throw errors.precondition(se.notPrepared);
    await tx.campaign.update({ where: { id: cid }, data: { status: "CLOSED" } });
    const { counts, openedEver } = await countsTx(tx, cid);
    const m = campaignMetrics(counts, openedEver);
    await audit(tx, actor, {
      businessId,
      action: "campaign.closed",
      entityType: "campaign",
      entityId: cid,
      metadata: { promotionId: c.promotionId, prepared: m.prepared, opened: m.opened, markedSent: m.markedSent, skipped: m.skipped, excluded: m.excluded },
      ip: ctx.ip,
    });
    return { changed: true };
  });
}

// ───────────────────────── Lectura (PRO-10) ─────────────────────────

/**
 * Orden estable de la lista (revisión PO N-4): el criterio de la preparación (perfil más reciente primero; a igual fecha,
 * id del perfil). No se reordena por estado: una fila no salta al marcarla, así dos personas que se reparten la lista
 * hablan de lo mismo y "el siguiente" es siempre el de abajo.
 */
function sortRecipients<T extends { profileId: string; profile: { createdAt: Date } }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      b.profile.createdAt.getTime() - a.profile.createdAt.getTime() ||
      (a.profileId < b.profileId ? 1 : a.profileId > b.profileId ? -1 : 0),
  );
}

/**
 * Detalle de una campaña preparada o cerrada: métricas honestas (PRO-RN-19) con `promotion:read`, y la lista de
 * destinatarios (primer nombre, número enmascarado, estado) solo con `campaign:send`.
 */
export async function getCampaignSend(actor: StaffActor, businessId: string, campaignId: string) {
  assertPermission(actor, "promotion:read", businessId);
  const cid = parseInput(uuidSchema, campaignId);
  const canSend = can(actor, "campaign:send", businessId);
  return withTenant(businessId, async (tx) => {
    const c = await tx.campaign.findFirst({ where: { id: cid, businessId } });
    if (!c) throw CAMPAIGN_NOT_FOUND();
    const p = await tx.promotion.findUniqueOrThrow({ where: { id: c.promotionId } });
    const b = await businessInfo(tx, businessId);
    const now = await dbClock(tx);
    const { counts, openedEver } = await countsTx(tx, cid);
    const rows = canSend
      ? await tx.campaignRecipient.findMany({
          where: { campaignId: cid },
          include: { profile: { select: { displayName: true, createdAt: true } } },
        })
      : [];
    const status = effectiveStatus(p, now);
    return {
      campaign: { id: c.id, status: c.status, segment: campaignSegmentInput(c), preparedAt: c.preparedAt, promotionId: c.promotionId },
      promotion: { id: p.id, name: p.name, effectiveStatus: status },
      timezone: b.timezone,
      /** PRO-RN-29, calculado con la hora de la base al cargar; el navegador lo vuelve a calcular al tocar "Abrir". */
      quietHoursNow: isQuietHours(now, b.timezone),
      canSend,
      /** Se puede ABRIR: permiso, campaña preparada y promoción vigente (PRO-RN-03). Marcar, saltar y deshacer no la exigen. */
      canOperate: canSend && c.status === "PREPARED" && canPrepareCampaign(p, now),
      metrics: campaignMetrics(counts, openedEver),
      recipients: sortRecipients(rows).map((r) => {
        const deadline = undoProblem(r, now) === null ? undoDeadline(r) : null;
        return {
          id: r.id,
          profileId: r.profileId,
          firstName: firstName(r.profile.displayName) || es.campaigns.emptyClientName,
          maskedPhone: maskPhone(r.phoneE164),
          status: r.status as RecipientStatus,
          excludedReason: r.excludedReason,
          /** Segundos que quedan para deshacer (hora de la base), o 0. */
          undoSecondsLeft: deadline ? Math.max(0, Math.floor((deadline.getTime() - now.getTime()) / 1000)) : 0,
        };
      }),
    };
  });
}
export type CampaignSendView = Awaited<ReturnType<typeof getCampaignSend>>;

// ───────────────────────── Privacidad (PRO-RN-27) ─────────────────────────

/** Mensajes preparados para un perfil (exportación de datos, derecho de acceso). */
export async function campaignMessagesForProfileTx(tx: Tx, profileId: string) {
  const rows = await tx.campaignRecipient.findMany({
    where: { profileId },
    orderBy: { createdAt: "asc" },
    include: { campaign: { select: { promotion: { select: { name: true } } } } },
  });
  return rows.map((r) => ({
    promotion: r.campaign.promotion.name,
    status: r.status,
    phoneE164: r.phoneE164,
    message: r.renderedMessage,
    preparedAt: r.createdAt,
    openedAt: r.openedAt,
    markedSentAt: r.markedSentAt,
    excludedReason: r.excludedReason,
  }));
}

/**
 * Anonimización (PRO-RN-27): saca al cliente de los envíos pendientes (PENDING u OPENED → EXCLUDED "ANONYMIZED") y
 * borra el número y el mensaje de todas sus filas (las marcas y fechas quedan para las métricas). Debe llamarse DESPUÉS
 * de marcar el perfil como anonimizado: el trigger solo admite la redacción de un perfil anonimizado. Devuelve cuántos
 * destinatarios pendientes se excluyeron.
 */
export async function redactCampaignRecipientsForAnonymizationTx(tx: Tx, businessId: string, profileId: string): Promise<number> {
  const excluded = await tx.$executeRaw`
    UPDATE campaign_recipients
       SET status = 'EXCLUDED', excluded_at = clock_timestamp(), excluded_reason = 'ANONYMIZED', updated_at = clock_timestamp()
     WHERE business_id = ${businessId}::uuid AND profile_id = ${profileId}::uuid AND status IN ('PENDING', 'OPENED')`;
  await tx.$executeRaw`
    UPDATE campaign_recipients
       SET phone_e164 = NULL, rendered_message = NULL, redacted_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE business_id = ${businessId}::uuid AND profile_id = ${profileId}::uuid AND redacted_at IS NULL`;
  return excluded;
}
