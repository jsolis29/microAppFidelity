"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import { createCampaignDraft, deleteCampaignDraft, previewCampaign, updateCampaignDraft } from "@/server/modules/messaging/campaigns";
import {
  closeCampaign,
  markRecipientSent,
  openRecipient,
  prepareCampaign,
  skipRecipient,
  undoRecipient,
} from "@/server/modules/messaging/campaign-send";
import { addContactExclusion, removeContactExclusion } from "@/server/modules/messaging/exclusions";
import { PROMOTION_CLEARABLE_FIELDS } from "@/server/modules/promotions/schemas";
import { changePromotionStatus, createPromotion, duplicatePromotion, updatePromotion } from "@/server/modules/promotions/service";
import { runAction } from "@/server/web/action";
import { requestContext, requireBusiness } from "@/server/web/session";

/** El businessId sale del slug + membresía, nunca del formulario. */
async function scope(slug: string) {
  const b = await requireBusiness(slug);
  return { actor: b.actor, businessId: b.businessId, ctx: await requestContext() };
}

export async function createPromotionAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("create_promotion", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const p = await createPromotion(actor, businessId, formToObject(form), ctx);
    redirect(`/panel/${slug}/promociones/${p.id}`);
  });
}

export async function updatePromotionAction(slug: string, promotionId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_promotion", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    // Vacío = borrar el texto; omitido = conservarlo (edición en vivo, B-1 de INC-08).
    await updatePromotion(actor, businessId, promotionId, formToObject(form, { keepEmpty: PROMOTION_CLEARABLE_FIELDS }), ctx);
  });
}

export async function changePromotionStatusAction(slug: string, promotionId: string, to: "ACTIVE" | "PAUSED" | "ENDED") {
  return runAction("change_promotion_status", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await changePromotionStatus(actor, businessId, promotionId, { to }, ctx);
  });
}

export async function duplicatePromotionAction(slug: string, promotionId: string) {
  return runAction("duplicate_promotion", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const copy = await duplicatePromotion(actor, businessId, promotionId, ctx);
    redirect(`/panel/${slug}/promociones/${copy.id}`);
  });
}

// ── Lista "no contactar" (INC-09) ──

export async function addContactExclusionAction(slug: string, _: ActionResult<{ changed: boolean }> | null, form: FormData) {
  return runAction("add_contact_exclusion", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await addContactExclusion(actor, businessId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/promociones/no-contactar`);
    return { changed: r.changed };
  });
}

export async function removeContactExclusionAction(slug: string, exclusionId: string) {
  return runAction("remove_contact_exclusion", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await removeContactExclusion(actor, businessId, exclusionId, ctx);
  });
}

// ── Campañas: borradores (INC-10) ──

/** Conteo en vivo del segmento, ejemplo real y mensaje renderizado (el compositor la llama al cambiar el segmento). */
export async function previewCampaignAction(slug: string, promotionId: string, input: Record<string, string>) {
  return runAction("preview_campaign", async () => {
    const { actor, businessId } = await scope(slug);
    return previewCampaign(actor, businessId, promotionId, input);
  });
}

export async function createCampaignAction(slug: string, promotionId: string, _: ActionResult<{ id: string }> | null, form: FormData) {
  return runAction("create_campaign", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const c = await createCampaignDraft(actor, businessId, promotionId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/promociones/${promotionId}`);
    return { id: c.id };
  });
}

export async function updateCampaignAction(slug: string, campaignId: string, _: ActionResult<{ id: string }> | null, form: FormData) {
  return runAction("update_campaign", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const c = await updateCampaignDraft(actor, businessId, campaignId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/promociones/${c.promotionId}`);
    return { id: c.id };
  });
}

/** Elimina el borrador y vuelve al detalle de la promoción (la página del borrador ya no existe). */
export async function deleteCampaignAction(slug: string, campaignId: string) {
  return runAction("delete_campaign", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const { promotionId } = await deleteCampaignDraft(actor, businessId, campaignId, ctx);
    redirect(`/panel/${slug}/promociones/${promotionId}`);
  });
}

// ── Envío manual asistido (INC-11) ──

/** Prepara el envío (congela destinatarios) y lleva al detalle de la campaña. */
export async function prepareCampaignAction(slug: string, promotionId: string, campaignId: string) {
  return runAction("prepare_campaign", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await prepareCampaign(actor, businessId, campaignId, ctx);
    revalidatePath(`/panel/${slug}/promociones/${promotionId}`);
    return r;
  });
}

/** "Abrir WhatsApp": devuelve el enlace (el navegador lo abre) o el motivo de exclusión. */
export async function openRecipientAction(slug: string, recipientId: string) {
  return runAction("open_recipient", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return openRecipient(actor, businessId, recipientId, ctx);
  });
}

export async function markRecipientSentAction(slug: string, recipientId: string) {
  return runAction("mark_recipient_sent", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return markRecipientSent(actor, businessId, recipientId, ctx);
  });
}

export async function skipRecipientAction(slug: string, recipientId: string) {
  return runAction("skip_recipient", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return skipRecipient(actor, businessId, recipientId, ctx);
  });
}

export async function undoRecipientAction(slug: string, recipientId: string) {
  return runAction("undo_recipient", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return undoRecipient(actor, businessId, recipientId, ctx);
  });
}

export async function closeCampaignAction(slug: string, campaignId: string) {
  return runAction("close_campaign", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await closeCampaign(actor, businessId, campaignId, ctx);
  });
}
