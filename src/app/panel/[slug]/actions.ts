"use server";

import { t } from "@/i18n";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/server/lib/errors";
import { AppError } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import { updateBusiness, updateBusinessSettings, uploadBusinessImage } from "@/server/modules/businesses/service";
import { hasAppointmentStampToday } from "@/server/modules/barbershop/appointment-stamp-service";
import { anonymizeCustomer, cardWhatsAppLink, createCustomerInPerson, renameCustomer, updateCustomer } from "@/server/modules/cards/service";
import { staffWithdrawConsent } from "@/server/modules/messaging/consent";
import { addProfileContactExclusion } from "@/server/modules/messaging/exclusions";
import { addStamp, adjustStamps, findCardByCedula, issueCardForProfile, lookupCard, redeemReward, registerAndIssueByCedula } from "@/server/modules/loyalty/service";
import { archiveProgram, createProgram, updateProgram, uploadProgramImage } from "@/server/modules/programs/service";
import { changeMemberRole, inviteStaff, revokeInvitation, revokeMember } from "@/server/modules/staff/service";
import { runAction } from "@/server/web/action";
import { requestContext, requireBusiness } from "@/server/web/session";

/** Resuelve el negocio desde el slug de la URL + membresía (el businessId nunca viene del cliente). */
async function scope(slug: string) {
  const b = await requireBusiness(slug);
  return { actor: b.actor, businessId: b.businessId, ctx: await requestContext() };
}

function fileFrom(form: FormData, name = "file"): File {
  const f = form.get(name);
  if (!(f instanceof File) || f.size === 0) throw new AppError("VALIDATION", "Selecciona una imagen.", { [name]: ["Selecciona una imagen."] });
  return f;
}

// ── Caja: escanear, sellar, canjear ──

export async function lookupCardAction(slug: string, code: string) {
  return runAction("lookup_card", async () => {
    const { actor, businessId } = await scope(slug);
    const card = await lookupCard(actor, businessId, code);
    return serializeCard(card, await hasAppointmentStampToday(actor, businessId, card.profile.id));
  });
}

export async function refreshCardAction(slug: string, cardId: string) {
  return runAction("refresh_card", async () => {
    const { actor, businessId } = await scope(slug);
    const { getCardForStaff } = await import("@/server/modules/loyalty/service");
    const card = await getCardForStaff(actor, businessId, cardId);
    return serializeCard(card, await hasAppointmentStampToday(actor, businessId, card.profile.id));
  });
}

/** `appointmentStampedToday`: el cliente ya recibió hoy el sello de una cita (aviso suave contra el doble sello). */
function serializeCard(card: Awaited<ReturnType<typeof lookupCard>>, appointmentStampedToday: boolean) {
  return {
    appointmentStampedToday,
    id: card.id,
    publicCode: card.publicCode,
    status: card.status,
    stampCount: card.stampCount,
    cycle: card.cycle,
    lastStampAt: card.lastStampAt?.toISOString() ?? null,
    customerName: card.profile.anonymizedAt ? "Cliente eliminado" : card.profile.displayName,
    profileId: card.profile.id,
    program: card.program,
    rewards: card.rewards.map((r) => ({ id: r.id, description: r.description, expiresAt: r.expiresAt?.toISOString() ?? null })),
    recent: card.stampTransactions.map((tx) => ({ id: tx.id, type: tx.type, delta: tx.delta, at: tx.createdAt.toISOString(), by: tx.performedBy?.name ?? null })),
  };
}
export type StaffCardView = ReturnType<typeof serializeCard>;

export async function addStampAction(slug: string, cardId: string, idempotencyKey: string) {
  return runAction("add_stamp", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return addStamp(actor, businessId, { cardId, idempotencyKey }, ctx);
  });
}

/** Caja por cédula: devuelve la tarjeta lista para sellar, o avisa que hay que registrar al cliente. */
export async function lookupByCedulaAction(slug: string, programId: string, cedula: string) {
  return runAction("lookup_cedula", async () => {
    const { actor, businessId } = await scope(slug);
    const r = await findCardByCedula(actor, businessId, { programId, cedula });
    if (r.status === "needs_registration") return { status: "needs_registration" as const };
    return { status: "found" as const, card: serializeCard(r.card, await hasAppointmentStampToday(actor, businessId, r.card.profile.id)) };
  });
}

export async function registerByCedulaAction(
  slug: string,
  input: { programId: string; cedula: string; name: string; email: string; phone?: string; acceptTerms: boolean },
) {
  return runAction("register_cedula", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const card = await registerAndIssueByCedula(actor, businessId, input, ctx);
    return serializeCard(card, await hasAppointmentStampToday(actor, businessId, card.profile.id));
  });
}

export async function redeemRewardAction(slug: string, rewardId: string, idempotencyKey: string) {
  return runAction("redeem_reward", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return redeemReward(actor, businessId, { rewardId, idempotencyKey }, ctx);
  });
}

export async function adjustStampsAction(slug: string, cardId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("adjust_stamps", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return adjustStamps(actor, businessId, { ...formToObject(form), cardId }, ctx);
  });
}

// ── Programas ──

export async function createProgramAction(slug: string, _: ActionResult<string> | null, form: FormData): Promise<ActionResult<string>> {
  return runAction("create_program", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const p = await createProgram(actor, businessId, formToObject(form), ctx);
    return p.id;
  });
}

export async function updateProgramAction(slug: string, programId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_program", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateProgram(actor, businessId, programId, formToObject(form), ctx);
  });
}

export async function archiveProgramAction(slug: string, programId: string) {
  return runAction("archive_program", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await archiveProgram(actor, businessId, programId, ctx);
  });
}

export async function uploadProgramImageAction(slug: string, programId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("upload_program_image", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await uploadProgramImage(actor, businessId, programId, fileFrom(form), ctx);
  });
}

// ── Negocio ──

export async function updateBusinessAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_business", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateBusiness(actor, businessId, formToObject(form), ctx);
  });
}

export async function uploadBusinessImageAction(slug: string, kind: "logo" | "icon", _: ActionResult<unknown> | null, form: FormData) {
  return runAction("upload_business_image", async () => {
    if (kind !== "logo" && kind !== "icon") throw new AppError("VALIDATION", "Tipo de imagen inválido.");
    const { actor, businessId, ctx } = await scope(slug);
    await uploadBusinessImage(actor, businessId, kind, fileFrom(form), ctx);
  });
}

export async function updateSettingsAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_settings", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateBusinessSettings(actor, businessId, { stampCooldownSeconds: form.get("stampCooldownSeconds") }, ctx);
  });
}

// ── Equipo ──

export async function inviteStaffAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("invite_staff", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const { emailSent } = await inviteStaff(actor, businessId, formToObject(form), ctx);
    return emailSent ? {} : { notice: t.invitation.notSent, noticeOnly: true };
  });
}

export async function revokeMemberAction(slug: string, membershipId: string) {
  return runAction("revoke_member", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await revokeMember(actor, businessId, membershipId, ctx);
  });
}

export async function changeRoleAction(slug: string, membershipId: string, form: FormData) {
  return runAction("change_role", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await changeMemberRole(actor, businessId, membershipId, form.get("role"), ctx);
  });
}

export async function revokeInvitationAction(slug: string, invitationId: string) {
  return runAction("revoke_invitation", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await revokeInvitation(actor, businessId, invitationId, ctx);
  });
}

// ── Clientes / privacidad ──

/** "Registrar baja" de WhatsApp a pedido del cliente (PRO-13). El personal no registra altas (D5). */
export async function withdrawConsentAction(slug: string, profileId: string, _: ActionResult<{ changed: boolean }> | null, form: FormData) {
  return runAction("staff_withdraw_consent", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await staffWithdrawConsent(actor, businessId, profileId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/clientes/${profileId}`);
    return r;
  });
}

/** Alta de cliente desde la lista (registro en el local). OWNER y MANAGER. Devuelve el perfil para ir a su ficha. */
export async function createCustomerAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("create_customer", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await createCustomerInPerson(actor, businessId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/clientes`);
    return r;
  });
}

/** Corregir el nombre del cliente desde su ficha. OWNER y MANAGER. */
export async function renameCustomerAction(slug: string, profileId: string, _: ActionResult<{ changed: boolean }> | null, form: FormData) {
  return runAction("rename_customer", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await renameCustomer(actor, businessId, profileId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/clientes/${profileId}`);
    revalidatePath(`/panel/${slug}/clientes`);
    return r;
  });
}

/** Editar los datos del cliente (nombre, cédula, correo, teléfono) desde su ficha. OWNER y MANAGER. */
export async function updateCustomerAction(slug: string, profileId: string, _: ActionResult<{ changed: boolean }> | null, form: FormData) {
  return runAction("update_customer", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await updateCustomer(actor, businessId, profileId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/clientes/${profileId}`);
    revalidatePath(`/panel/${slug}/clientes`);
    return r;
  });
}

/** "No contactar" desde la ficha (PRO-RN-23): bloquea el teléfono del perfil. OWNER y MANAGER. */
export async function excludeProfileContactAction(slug: string, profileId: string, form: FormData) {
  return runAction("exclude_profile_contact", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await addProfileContactExclusion(actor, businessId, profileId, formToObject(form), ctx);
    revalidatePath(`/panel/${slug}/clientes/${profileId}`);
    return { changed: r.changed };
  });
}

/** "Nueva tarjeta" desde la ficha del cliente: lo inscribe en el programa elegido. Personal con stamp:create. */
export async function createCardAction(slug: string, profileId: string, _: ActionResult<{ cardId: string }> | null, form: FormData): Promise<ActionResult<{ cardId: string }>> {
  return runAction("create_card_for_profile", async () => {
    const { actor, businessId } = await scope(slug);
    const card = await issueCardForProfile(actor, businessId, { programId: form.get("programId"), profileId });
    revalidatePath(`/panel/${slug}/clientes/${profileId}`);
    return { cardId: card.id };
  });
}

/** "Enviar por WhatsApp": devuelve el enlace de wa.me con el enlace permanente de la tarjeta. Personal con card:read. */
export async function cardWhatsAppAction(slug: string, cardId: string): Promise<ActionResult<{ url: string }>> {
  return runAction("card_whatsapp_link", async () => {
    const { actor, businessId } = await scope(slug);
    return cardWhatsAppLink(actor, businessId, cardId);
  });
}

export async function anonymizeCustomerAction(slug: string, profileId: string) {
  return runAction("anonymize_customer", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await anonymizeCustomer(actor, businessId, profileId, ctx);
  });
}
