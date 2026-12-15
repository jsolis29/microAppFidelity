"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { deleteSession } from "@/server/auth/session-store";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import { consumeCustomerLoginLink, requestCustomerLoginLink } from "@/server/modules/auth/service";
import { joinProgram } from "@/server/modules/cards/service";
import { grantMyWhatsAppConsent, withdrawMyWhatsAppConsent } from "@/server/modules/messaging/consent";
import { runAction } from "@/server/web/action";
import { CUSTOMER_COOKIE, clearSessionCookie, getCustomerActor, requestContext, setSessionCookie } from "@/server/web/session";

export type JoinOutcome = { checkEmail: true; whatsappPending: boolean };

export async function joinProgramAction(
  slug: string,
  programId: string,
  _: ActionResult<JoinOutcome> | null,
  form: FormData,
): Promise<ActionResult<JoinOutcome>> {
  return runAction("join_program", async () => {
    const ctx = await requestContext();
    const r = await joinProgram(slug, programId, formToObject(form), ctx, await getCustomerActor());
    if (r.status === "SESSION_CREATED") {
      await setSessionCookie(CUSTOMER_COOKIE, r.session.token, r.session.expiresAt);
      redirect(`/mis-tarjetas/${r.cardId}?nueva=1`);
    }
    if (r.status === "CARD_ISSUED") redirect(`/mis-tarjetas/${r.cardId}?nueva=1`);
    return { checkEmail: true as const, whatsappPending: r.whatsappPending };
  });
}

export async function requestAccessAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return runAction("customer_request_access", async () => {
    await requestCustomerLoginLink(formToObject(form), await requestContext());
  });
}

export async function consumeAccessAction(token: string): Promise<ActionResult<string>> {
  return runAction("customer_consume_access", async () => {
    const s = await consumeCustomerLoginLink(token, await requestContext());
    await setSessionCookie(CUSTOMER_COOKIE, s.token, s.expiresAt);
    redirect("/mis-tarjetas");
  });
}

async function requireCustomer() {
  const customer = await getCustomerActor();
  if (!customer) redirect("/mis-tarjetas/acceso");
  return customer;
}

/** "Mis tarjetas": dejar de recibir promociones por WhatsApp de un negocio (efecto inmediato, CA-PRO-12). */
export async function withdrawWhatsAppAction(profileId: string, _?: ActionResult | null, __?: FormData): Promise<ActionResult> {
  return runAction("customer_withdraw_whatsapp", async () => {
    await withdrawMyWhatsAppConsent(await requireCustomer(), profileId, await requestContext());
    revalidatePath("/mis-tarjetas");
  });
}

/** "Mis tarjetas": aceptar (o volver a aceptar) promociones por WhatsApp con el número indicado. */
export async function grantWhatsAppAction(profileId: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  return runAction("customer_grant_whatsapp", async () => {
    await grantMyWhatsAppConsent(await requireCustomer(), profileId, formToObject(form), await requestContext());
    revalidatePath("/mis-tarjetas");
  });
}

export async function customerLogoutAction() {
  const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  if (token) await deleteSession(token);
  await clearSessionCookie(CUSTOMER_COOKIE);
  redirect("/mis-tarjetas/acceso");
}
