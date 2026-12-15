"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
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
    await updatePromotion(actor, businessId, promotionId, formToObject(form), ctx);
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
