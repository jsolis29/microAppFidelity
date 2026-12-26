"use server";

import type { ActionResult } from "@/server/lib/errors";
import { AppError } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import {
  createBusiness,
  purgeBusiness,
  registerAnnualPayment,
  setBusinessStatus,
  setBusinessTrialEnd,
  updateBusiness,
  uploadBusinessImage,
} from "@/server/modules/businesses/service";
import { setAppointmentsOverride } from "@/server/modules/barbershop/service";
import { setWebsiteSettings, updateWebsiteContent } from "@/server/modules/website/service";
import {
  checkWhatsappConnection,
  processWhatsappNow,
  saveWhatsappCredentials,
  saveWhatsappSettings,
  sendWhatsappTest,
  syncWhatsappTemplates,
} from "@/server/modules/whatsapp/service";
import { resetUserAccess, setPlatformRole, setUserStatus, updatePlatformSettings, type PlatformSettingsSection } from "@/server/modules/platform/service";
import type { ActionNotice } from "@/components/ui/action-form";
import { t } from "@/i18n";
import { inviteStaff } from "@/server/modules/staff/service";
import { runAction } from "@/server/web/action";
import { requestContext, requireSuperAdmin } from "@/server/web/session";

async function admin() {
  return { actor: await requireSuperAdmin(), ctx: await requestContext() };
}

export async function createBusinessAction(_: ActionResult<{ id: string } & ActionNotice> | null, form: FormData): Promise<ActionResult<{ id: string } & ActionNotice>> {
  return runAction("admin_create_business", async () => {
    const { actor, ctx } = await admin();
    const b = await createBusiness(actor, formToObject(form), ctx);
    return { id: b.id, ...(b.invitationSent ? {} : { notice: t.invitation.businessCreatedNotSent, noticeOnly: true }) };
  });
}

export async function updateBusinessAdminAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_update_business", async () => {
    const { actor, ctx } = await admin();
    await updateBusiness(actor, id, formToObject(form), ctx);
  });
}

export async function uploadBusinessImageAdminAction(id: string, kind: "logo" | "icon", _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_upload_image", async () => {
    const { actor, ctx } = await admin();
    const f = form.get("file");
    if (!(f instanceof File) || f.size === 0) throw new AppError("VALIDATION", "Selecciona una imagen.", { file: ["Selecciona una imagen."] });
    await uploadBusinessImage(actor, id, kind, f, ctx);
  });
}

export async function setBusinessStatusAction(id: string, status: "ACTIVE" | "SUSPENDED" | "ARCHIVED", form: FormData) {
  return runAction("admin_business_status", async () => {
    const { actor, ctx } = await admin();
    await setBusinessStatus(actor, id, status, formToObject(form), ctx);
  });
}

export async function setAppointmentsOverrideAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_appointments_override", async () => {
    const { actor, ctx } = await admin();
    await setAppointmentsOverride(actor, id, formToObject(form), ctx);
  });
}

export async function setWebsiteSettingsAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_website_settings", async () => {
    const { actor, ctx } = await admin();
    await setWebsiteSettings(actor, id, formToObject(form), ctx);
  });
}

export async function updateWebsiteContentAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_website_content", async () => {
    const { actor, ctx } = await admin();
    await updateWebsiteContent(actor, id, formToObject(form), ctx);
  });
}

export async function saveWhatsappSettingsAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_whatsapp_settings", async () => {
    const { actor, ctx } = await admin();
    await saveWhatsappSettings(actor, id, formToObject(form), ctx);
  });
}

export async function saveWhatsappCredentialsAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_whatsapp_credentials", async () => {
    const { actor, ctx } = await admin();
    await saveWhatsappCredentials(actor, id, formToObject(form), ctx);
  });
}

export async function checkWhatsappAction(id: string) {
  return runAction("admin_whatsapp_check", async () => {
    const { actor, ctx } = await admin();
    await checkWhatsappConnection(actor, id, ctx);
  });
}

export async function syncWhatsappTemplatesAction(id: string) {
  return runAction("admin_whatsapp_templates", async () => {
    const { actor, ctx } = await admin();
    await syncWhatsappTemplates(actor, id, ctx);
  });
}

export async function sendWhatsappTestAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_whatsapp_test", async () => {
    const { actor, ctx } = await admin();
    const { simulated } = await sendWhatsappTest(actor, id, formToObject(form), ctx);
    return simulated ? { notice: t.whatsapp.testSimulated, noticeOnly: true } : {};
  });
}

export async function processWhatsappAction(id: string) {
  return runAction("admin_whatsapp_process", async () => {
    const { actor } = await admin();
    await processWhatsappNow(actor, id);
  });
}

export async function setBusinessTrialEndAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_business_trial", async () => {
    const { actor, ctx } = await admin();
    await setBusinessTrialEnd(actor, id, formToObject(form), ctx);
  });
}

export async function registerAnnualPaymentAction(id: string, form: FormData) {
  return runAction("admin_business_payment", async () => {
    const { actor, ctx } = await admin();
    await registerAnnualPayment(actor, id, formToObject(form), ctx);
  });
}

export async function purgeBusinessAction(id: string, form: FormData) {
  return runAction("admin_purge_business", async () => {
    const { actor, ctx } = await admin();
    await purgeBusiness(actor, id, formToObject(form), ctx);
  });
}

export async function inviteOwnerAction(id: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_invite", async () => {
    const { actor, ctx } = await admin();
    const { emailSent } = await inviteStaff(actor, id, formToObject(form), ctx);
    return emailSent ? {} : { notice: t.invitation.notSent, noticeOnly: true };
  });
}

export async function setUserStatusAction(userId: string, status: "ACTIVE" | "SUSPENDED") {
  return runAction("admin_user_status", async () => {
    const { actor, ctx } = await admin();
    await setUserStatus(actor, userId, status, ctx);
  });
}

export async function setPlatformRoleAction(userId: string, role: "USER" | "SUPER_ADMIN") {
  return runAction("admin_platform_role", async () => {
    const { actor, ctx } = await admin();
    await setPlatformRole(actor, userId, role, ctx);
  });
}

export async function resetUserAccessAction(userId: string) {
  return runAction("admin_reset_access", async () => {
    const { actor, ctx } = await admin();
    await resetUserAccess(actor, userId, ctx);
  });
}

export async function updatePlatformSettingsAction(section: PlatformSettingsSection, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("admin_platform_settings", async () => {
    const { actor, ctx } = await admin();
    await updatePlatformSettings(actor, section, formToObject(form), ctx);
  });
}
