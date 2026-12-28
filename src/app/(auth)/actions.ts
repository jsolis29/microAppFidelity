"use server";

import { redirect } from "next/navigation";
import { deleteAllUserSessions, deleteSession } from "@/server/auth/session-store";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import { acceptInvitation, loginStaff, requestStaffPasswordReset, resetStaffPassword } from "@/server/modules/auth/service";
import { startFreeTrial } from "@/server/modules/businesses/service";
import { runAction } from "@/server/web/action";
import { STAFF_COOKIE, clearSessionCookie, getStaffActor, requestContext, setSessionCookie } from "@/server/web/session";
import { cookies } from "next/headers";

/** Solo rutas internas (evita redirecciones abiertas a otros dominios). */
function safeNext(next: unknown): string | null {
  return typeof next === "string" && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : null;
}

export async function loginAction(_: ActionResult<string> | null, form: FormData): Promise<ActionResult<string>> {
  return runAction("login", async () => {
    const ctx = await requestContext();
    const session = await loginStaff(formToObject(form), ctx);
    await setSessionCookie(STAFF_COOKIE, session.token, session.expiresAt);
    // Redirección en el servidor: al fijar la cookie Next vuelve a renderizar la ruta actual.
    redirect(safeNext(form.get("next")) ?? "/panel");
  });
}

export async function logoutAction() {
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  if (token) await deleteSession(token);
  await clearSessionCookie(STAFF_COOKIE);
  redirect("/entrar");
}

export async function logoutEverywhereAction() {
  const actor = await getStaffActor();
  if (actor) await deleteAllUserSessions(actor.userId);
  await clearSessionCookie(STAFF_COOKIE);
  redirect("/entrar");
}

export async function requestResetAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return runAction("request_reset", async () => {
    await requestStaffPasswordReset(formToObject(form), await requestContext());
  });
}

export async function resetPasswordAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return runAction("reset_password", async () => {
    await resetStaffPassword(formToObject(form), await requestContext());
  });
}

/** Alta self-service de la prueba gratuita desde el landing: crea el negocio y la cuenta, y entra directo al panel. */
export async function startTrialAction(_: ActionResult<unknown> | null, form: FormData): Promise<ActionResult<unknown>> {
  return runAction("start_trial", async () => {
    const ctx = await requestContext();
    const r = await startFreeTrial(formToObject(form), ctx);
    await setSessionCookie(STAFF_COOKIE, r.token, r.expiresAt);
    redirect(`/panel/${r.slug}`);
  });
}

export async function acceptInvitationAction(_: ActionResult<string> | null, form: FormData): Promise<ActionResult<string>> {
  return runAction("accept_invitation", async () => {
    const ctx = await requestContext();
    const r = await acceptInvitation(formToObject(form), ctx);
    await setSessionCookie(STAFF_COOKIE, r.token, r.expiresAt);
    redirect("/panel");
  });
}
