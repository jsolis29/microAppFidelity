"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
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
