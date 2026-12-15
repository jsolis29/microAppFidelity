/**
 * Campañas por WhatsApp: borradores (INC-10: PRO-06, PRO-07, PRO-RN-03, PRO-RN-06, PRO-RN-08 a 13).
 *
 * - Un borrador guarda la promoción, el segmento con sus parámetros y la plantilla del mensaje. Preparar los
 *   destinatarios y enviar está en `campaign-send.ts` (INC-11, con `campaign:send`).
 * - Solo se crean y editan borradores de promociones en estado efectivo ACTIVE (PRO-RN-03; una "Programada" no admite
 *   campañas, revisión de INC-08). Eliminar un borrador se permite siempre.
 * - Permisos: ver con `promotion:read`; crear, editar, eliminar y la vista previa (que muestra un primer nombre real)
 *   con `promotion:manage`. Una promoción o campaña de otro negocio responde NOT_FOUND.
 * - Auditoría `campaign.created|updated|deleted` sin texto libre (ni el mensaje ni nombres de clientes).
 */
import { z } from "zod";
import type { Campaign, Prisma, Promotion } from "@/generated/prisma/client";
import { es } from "@/i18n/es";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors, fromZodError } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { utcToZoned } from "@/server/modules/barbershop/scheduling";
import { benefitLabel, canPrepareCampaign, effectiveStatus } from "@/server/modules/promotions/domain";
import {
  composerProblemMessage,
  expiryLabel,
  renderMessage,
  validateTemplate,
  worstCaseLength,
  type PromotionMessageContext,
} from "./composer-domain";
import { campaignMessageSchema, segmentInputSchema } from "./schemas";
import { previewSegment, sampleContactable } from "./segments";
import type { SegmentInput } from "./segments-domain";

const ce = es.campaigns.errors;
const CAMPAIGN_NOT_FOUND = () => errors.notFound("La campaña");
const PROMOTION_NOT_FOUND = () => errors.notFound("La promoción");

// ───────────────────────── Auxiliares ─────────────────────────

/** Segmento guardado → entrada validada (los parámetros se vuelven a validar al leer). */
export function campaignSegmentInput(c: Pick<Campaign, "segment" | "segmentParams">): SegmentInput {
  const params = c.segmentParams && typeof c.segmentParams === "object" && !Array.isArray(c.segmentParams) ? c.segmentParams : {};
  return segmentInputSchema.parse({ ...params, segment: c.segment }) as SegmentInput;
}

/** Valida el segmento y el mensaje juntos para mostrar todos los errores de campo de una vez. */
function parseDraft(input: unknown): { segment: SegmentInput; messageTemplate: string } {
  const seg = segmentInputSchema.safeParse(input);
  const msg = campaignMessageSchema.safeParse(input);
  if (!seg.success || !msg.success) throw fromZodError(new z.ZodError([...(seg.error?.issues ?? []), ...(msg.error?.issues ?? [])]));
  return { segment: seg.data as SegmentInput, messageTemplate: msg.data.messageTemplate };
}

function segmentColumns(s: SegmentInput): { segment: SegmentInput["segment"]; segmentParams: Prisma.InputJsonObject } {
  const { segment, ...params } = s;
  return { segment, segmentParams: params };
}

export async function businessInfo(tx: Tx, businessId: string) {
  return tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true, timezone: true, currency: true } });
}

/** Valores de las variables que dependen de la promoción y del negocio (todo menos el cliente). */
export function promotionContext(p: Promotion, b: { name: string; timezone: string; currency: string }): PromotionMessageContext {
  return {
    businessName: b.name,
    promotionName: p.name,
    benefit: benefitLabel(p, b.currency),
    expiryLabel: expiryLabel(p.endsAt, b.timezone),
  };
}

async function findPromotion(tx: Tx, businessId: string, promotionId: string): Promise<Promotion> {
  const p = await tx.promotion.findFirst({ where: { id: promotionId, businessId } });
  if (!p) throw PROMOTION_NOT_FOUND();
  return p;
}

/**
 * Promoción vigente con la fila compartida (FOR SHARE): un cambio de estado simultáneo (que toma FOR UPDATE) espera a
 * que termine esta transacción, así que no se guarda un borrador de una promoción que se acaba de pausar.
 */
async function lockActivePromotion(tx: Tx, businessId: string, promotionId: string, now: Date): Promise<Promotion> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM promotions WHERE id = ${promotionId}::uuid AND business_id = ${businessId}::uuid FOR SHARE`;
  if (rows.length === 0) throw PROMOTION_NOT_FOUND();
  const p = await tx.promotion.findUniqueOrThrow({ where: { id: promotionId } });
  if (!canPrepareCampaign(p, now)) throw errors.precondition(ce.notActive);
  return p;
}

/** Bloquea el borrador (FOR UPDATE). Otro negocio o inexistente → NOT_FOUND; ya preparado → PRECONDITION. */
async function lockDraft(tx: Tx, businessId: string, campaignId: string): Promise<Campaign> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM campaigns WHERE id = ${campaignId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw CAMPAIGN_NOT_FOUND();
  const c = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (c.status !== "DRAFT") throw errors.precondition(ce.notDraft);
  return c;
}

/** Valida la plantilla con el peor caso (nombre de cliente de 40 caracteres) como error del campo del mensaje. */
function assertTemplate(template: string, ctx: PromotionMessageContext) {
  const problem = validateTemplate(template, ctx);
  if (problem) {
    const message = composerProblemMessage(problem);
    throw new AppError("VALIDATION", message, { messageTemplate: [message] });
  }
}

/**
 * Revalida la plantilla de un borrador con el contexto ACTUAL (INC-10 N-1). Un borrador válido al guardarse puede dejar
 * de serlo: extender `endsAt` alarga {fecha_vencimiento}, "Sin fecha de fin" la elimina y renombrar el negocio cambia
 * {nombre_negocio} (y el pie). Devuelve el error en español o null. `prepareCampaign` (INC-11) la llama dentro de la
 * transacción con la promoción bloqueada y responde VALIDATION en `messageTemplate` sin crear destinatarios.
 */
export async function revalidateCampaignDraftTx(
  tx: Tx,
  businessId: string,
  campaign: Pick<Campaign, "messageTemplate" | "promotionId">,
  promotion?: Promotion,
): Promise<string | null> {
  const p = promotion ?? (await findPromotion(tx, businessId, campaign.promotionId));
  const problem = validateTemplate(campaign.messageTemplate, promotionContext(p, await businessInfo(tx, businessId)));
  return problem ? composerProblemMessage(problem) : null;
}

/** El error de revalidación, solo para borradores (una campaña preparada ya congeló sus mensajes). */
function draftProblem(c: Campaign, ctx: PromotionMessageContext): string | null {
  if (c.status !== "DRAFT") return null;
  const problem = validateTemplate(c.messageTemplate, ctx);
  return problem ? composerProblemMessage(problem) : null;
}

function present(c: Campaign, ctx: PromotionMessageContext) {
  return {
    /** Error del borrador con el contexto actual (N-1), o null si sigue siendo válido. */
    problem: draftProblem(c, ctx),
    id: c.id,
    promotionId: c.promotionId,
    status: c.status,
    channel: c.channel,
    segment: campaignSegmentInput(c),
    messageTemplate: c.messageTemplate,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
export type CampaignView = ReturnType<typeof present>;

// ───────────────────────── Lectura ─────────────────────────

/** Campañas de una promoción (más recientes primero). */
export async function listPromotionCampaigns(actor: StaffActor, businessId: string, promotionId: string) {
  assertPermission(actor, "promotion:read", businessId);
  const id = parseInput(uuidSchema, promotionId);
  return withTenant(businessId, async (tx) => {
    const p = await findPromotion(tx, businessId, id);
    const ctx = promotionContext(p, await businessInfo(tx, businessId));
    const rows = await tx.campaign.findMany({ where: { businessId, promotionId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return rows.map((c) => present(c, ctx));
  });
}

/**
 * Datos del compositor: la promoción (con su estado efectivo), los valores de las variables que no dependen del
 * cliente y, si se edita, el borrador.
 */
export async function getCampaignComposer(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  campaignId: string | null,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const pid = parseInput(uuidSchema, promotionId);
  const cid = campaignId === null ? null : parseInput(uuidSchema, campaignId);
  return withTenant(businessId, async (tx) => {
    const p = await findPromotion(tx, businessId, pid);
    const b = await businessInfo(tx, businessId);
    let campaign: CampaignView | null = null;
    if (cid) {
      const c = await tx.campaign.findFirst({ where: { id: cid, businessId, promotionId: pid } });
      if (!c) throw CAMPAIGN_NOT_FOUND();
      campaign = present(c, promotionContext(p, b));
    }
    return {
      promotion: {
        id: p.id,
        name: p.name,
        template: p.template,
        effectiveStatus: effectiveStatus(p, now),
        startDate: utcToZoned(p.startsAt, b.timezone).date,
      },
      canCompose: canPrepareCampaign(p, now),
      context: promotionContext(p, b),
      campaign,
    };
  });
}

/**
 * Vista previa (PRO-RN-06, PRO-RN-12): conteo en vivo del segmento con su desglose (`previewSegment`) y el mensaje
 * renderizado con un cliente contactable real (`sampleContactable`: solo id y primer nombre) o, si hay 0, con datos de
 * ejemplo. También devuelve el largo en el peor caso, que es el que se valida al guardar.
 */
export async function previewCampaign(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  input: unknown,
  /** Sin valor: la hora de la base (los envíos previos los escribe la base). */
  now?: Date,
) {
  assertPermission(actor, "promotion:manage", businessId);
  const pid = parseInput(uuidSchema, promotionId);
  const segment = parseInput(segmentInputSchema, input) as SegmentInput;
  const raw = input && typeof input === "object" && "messageTemplate" in input ? (input as { messageTemplate: unknown }).messageTemplate : "";
  const template = campaignMessageSchema.safeParse({ messageTemplate: raw });
  const ctx = await withTenant(businessId, async (tx) => promotionContext(await findPromotion(tx, businessId, pid), await businessInfo(tx, businessId)));

  const audience = await previewSegment(actor, businessId, segment, now);
  const sample = await sampleContactable(actor, businessId, segment, now);
  const customerName = sample?.firstName ?? es.campaigns.sampleName;
  const messageTemplate = template.success ? template.data.messageTemplate : "";
  const rendered = renderMessage(messageTemplate, { ...ctx, customerName });
  return {
    audience,
    /** Solo el primer nombre: el id del perfil no sale del servidor. */
    sample: sample ? { firstName: sample.firstName } : null,
    isExample: sample === null,
    preview: rendered.ok ? { ok: true as const, text: rendered.text } : { ok: false as const, error: composerProblemMessage(rendered.problem) },
    worstCaseLength: worstCaseLength(messageTemplate, ctx),
  };
}

// ───────────────────────── Escritura ─────────────────────────

/** Crea un borrador de campaña para una promoción vigente (PRO-06, PRO-07, PRO-RN-03). */
export async function createCampaignDraft(
  actor: StaffActor,
  businessId: string,
  promotionId: string,
  input: unknown,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const pid = parseInput(uuidSchema, promotionId);
  const d = parseDraft(input);
  return withTenant(businessId, async (tx) => {
    const p = await lockActivePromotion(tx, businessId, pid, now);
    const pctx = promotionContext(p, await businessInfo(tx, businessId));
    assertTemplate(d.messageTemplate, pctx);
    const c = await tx.campaign.create({
      data: {
        businessId,
        promotionId: p.id,
        ...segmentColumns(d.segment),
        messageTemplate: d.messageTemplate,
        channel: "WHATSAPP_MANUAL",
        status: "DRAFT",
        createdById: actor.userId,
      },
    });
    await audit(tx, actor, {
      businessId,
      action: "campaign.created",
      entityType: "campaign",
      entityId: c.id,
      metadata: { promotionId: p.id, segment: c.segment, segmentParams: c.segmentParams as Prisma.InputJsonObject, channel: c.channel },
      ip: ctx.ip,
    });
    return present(c, pctx);
  });
}

/** Edita un borrador (segmento, parámetros y mensaje). La promoción tiene que seguir vigente. */
export async function updateCampaignDraft(
  actor: StaffActor,
  businessId: string,
  campaignId: string,
  input: unknown,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "promotion:manage", businessId);
  const cid = parseInput(uuidSchema, campaignId);
  const d = parseDraft(input);
  return withTenant(businessId, async (tx) => {
    const before = await lockDraft(tx, businessId, cid);
    const p = await lockActivePromotion(tx, businessId, before.promotionId, now);
    const pctx = promotionContext(p, await businessInfo(tx, businessId));
    assertTemplate(d.messageTemplate, pctx);
    const updated = await tx.campaign.update({
      where: { id: cid },
      data: { ...segmentColumns(d.segment), messageTemplate: d.messageTemplate },
    });
    await audit(tx, actor, {
      businessId,
      action: "campaign.updated",
      entityType: "campaign",
      entityId: cid,
      metadata: {
        promotionId: p.id,
        segment: updated.segment,
        segmentParams: updated.segmentParams as Prisma.InputJsonObject,
        messageChanged: before.messageTemplate !== updated.messageTemplate,
      },
      ip: ctx.ip,
    });
    return present(updated, pctx);
  });
}

/** Elimina un borrador (en cualquier estado de la promoción). Una campaña preparada no se elimina. */
export async function deleteCampaignDraft(actor: StaffActor, businessId: string, campaignId: string, ctx: RequestContext) {
  assertPermission(actor, "promotion:manage", businessId);
  const cid = parseInput(uuidSchema, campaignId);
  return withTenant(businessId, async (tx) => {
    const c = await lockDraft(tx, businessId, cid);
    await tx.campaign.delete({ where: { id: cid } });
    await audit(tx, actor, {
      businessId,
      action: "campaign.deleted",
      entityType: "campaign",
      entityId: cid,
      metadata: { promotionId: c.promotionId, segment: c.segment },
      ip: ctx.ip,
    });
    return { promotionId: c.promotionId };
  });
}
