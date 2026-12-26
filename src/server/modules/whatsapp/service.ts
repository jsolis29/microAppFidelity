/** Configuración de WhatsApp de un negocio (solo super admin) y consulta de mensajes para la ficha de la cita. */
import { z } from "zod";
import type { WhatsappAccount } from "@/generated/prisma/client";
import { t } from "@/i18n";
import { generateToken } from "@/server/auth/crypto";
import { assertPermission, assertSuperAdmin, type StaffActor } from "@/server/auth/rbac";
import { withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { env } from "@/server/env";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { sealSecret, secretBoxReady } from "@/server/lib/secret-box";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { normalizePhone } from "@/server/modules/messaging/phone";
import { cloudApi, WhatsappApiError, type CloudApi, type MetaCredentials } from "./cloud-api";
import { metaCredentials, secretContext } from "./credentials";
import { deliver, processWhatsappBatch } from "./dispatch";
import { REMINDER_HOURS, SAMPLE_PARAMS, TEMPLATES, type AppointmentMessageKind, type FailureReason, type SkipReason } from "./domain";

const w = t.whatsapp;
const checkbox = z.preprocess((v) => v === "on" || v === true, z.boolean());

const settingsSchema = z.object({
  mode: z.enum(["OFF", "SIMULATED", "META"]),
  confirmationEnabled: checkbox,
  reminderEnabled: checkbox,
  reminderHours: z.coerce.number().refine((n) => (REMINDER_HOURS as readonly number[]).includes(n), "Elige una opción de la lista."),
});

const metaId = z.string({ error: w.idInvalid }).trim().regex(/^\d{5,25}$/, w.idInvalid);
/** Vacío = conservar el guardado. */
const secret = (min: number, max: number) =>
  z.string().trim().optional().transform((v) => v || undefined).pipe(z.string().regex(/^[\x21-\x7e]+$/, w.secretInvalid).min(min, w.secretInvalid).max(max, w.secretInvalid).optional());
const metaSchema = z.object({ phoneNumberId: metaId, wabaId: metaId, accessToken: secret(20, 2000), appSecret: secret(16, 200) });

export function whatsappReason(reason: string | null): string | null {
  return reason ? (w.reason[reason as FailureReason | SkipReason] ?? w.reason.OTHER) : null;
}

const messageSelect = { id: true, kind: true, status: true, simulated: true, reason: true, providerErrorCode: true, createdAt: true, sentAt: true, deliveredAt: true, readAt: true } as const;

/** Nunca devuelve el token ni la clave: solo si están guardados. */
export async function getWhatsappForAdmin(actor: StaffActor, businessId: string) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  return withPlatform(async (tx) => {
    const a = await tx.whatsappAccount.findUnique({ where: { businessId: id } });
    const messages = await tx.whatsappMessage.findMany({ where: { businessId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, select: messageSelect });
    return {
      mode: a?.mode ?? "OFF",
      confirmationEnabled: a?.confirmationEnabled ?? true,
      reminderEnabled: a?.reminderEnabled ?? true,
      reminderHours: a?.reminderHours ?? 24,
      phoneNumberId: a?.phoneNumberId ?? null,
      wabaId: a?.wabaId ?? null,
      hasAccessToken: Boolean(a?.accessTokenEnc),
      hasAppSecret: Boolean(a?.appSecretEnc),
      displayPhone: a?.displayPhone ?? null,
      verifiedName: a?.verifiedName ?? null,
      lastCheckedAt: a?.lastCheckedAt ?? null,
      lastError: whatsappReason(a?.lastError ?? null),
      templates: { CONFIRMATION: a?.confirmationTemplateStatus ?? null, REMINDER: a?.reminderTemplateStatus ?? null },
      webhook: a?.appSecretEnc ? { url: `${env().APP_URL}/api/webhooks/whatsapp/${id}`, verifyToken: a.verifyToken } : null,
      encryptionReady: secretBoxReady(),
      messages,
    };
  });
}

/** Crea la fila (apagada) la primera vez y la bloquea. */
async function lockAccount(tx: Tx, businessId: string): Promise<WhatsappAccount> {
  if (!(await tx.business.findUnique({ where: { id: businessId }, select: { id: true } }))) throw errors.notFound("El negocio");
  await tx.whatsappAccount.createMany({ data: [{ businessId, verifyToken: generateToken(24) }], skipDuplicates: true });
  await tx.$queryRaw`SELECT business_id FROM whatsapp_accounts WHERE business_id = ${businessId}::uuid FOR UPDATE`;
  return tx.whatsappAccount.findUniqueOrThrow({ where: { businessId } });
}

export async function saveWhatsappSettings(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const data = parseInput(settingsSchema, input);
  await withPlatform(async (tx) => {
    const a = await lockAccount(tx, id);
    if (data.mode === "META" && !(a.wabaId && a.phoneNumberId && a.accessTokenEnc && a.appSecretEnc)) throw new AppError("VALIDATION", w.metaIncomplete, { mode: [w.metaIncomplete] });
    await tx.whatsappAccount.update({ where: { businessId: id }, data });
    await audit(tx, actor, { businessId: id, action: "whatsapp.settings_updated", entityType: "business", entityId: id, metadata: { from: a.mode, ...data }, ip: ctx.ip });
  });
}

export async function saveWhatsappCredentials(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const data = parseInput(metaSchema, input);
  if (!secretBoxReady()) throw errors.precondition(w.noKey);
  try {
    await withPlatform(async (tx) => {
      const a = await lockAccount(tx, id);
      const missing: Record<string, string[]> = {};
      if (!data.accessToken && !a.accessTokenEnc) missing.accessToken = [w.metaIncomplete];
      if (!data.appSecret && !a.appSecretEnc) missing.appSecret = [w.metaIncomplete];
      if (Object.keys(missing).length) throw new AppError("VALIDATION", w.metaIncomplete, missing);
      const accountChanged = a.wabaId !== data.wabaId;
      const numberChanged = a.phoneNumberId !== data.phoneNumberId;
      await tx.whatsappAccount.update({
        where: { businessId: id },
        data: {
          wabaId: data.wabaId,
          phoneNumberId: data.phoneNumberId,
          ...(data.accessToken ? { accessTokenEnc: sealSecret(data.accessToken, secretContext(id, "access_token")) } : {}),
          ...(data.appSecret ? { appSecretEnc: sealSecret(data.appSecret, secretContext(id, "app_secret")) } : {}),
          // Las plantillas se aprueban por cuenta: con otra cuenta hay que crearlas de nuevo.
          ...(accountChanged ? { confirmationTemplateStatus: null, reminderTemplateStatus: null } : {}),
          ...(accountChanged || numberChanged ? { displayPhone: null, verifiedName: null, lastCheckedAt: null } : {}),
          lastError: null,
        },
      });
      await audit(tx, actor, {
        businessId: id,
        action: "whatsapp.credentials_updated",
        entityType: "business",
        entityId: id,
        metadata: { accountChanged, numberChanged, tokenChanged: Boolean(data.accessToken), secretChanged: Boolean(data.appSecret) },
        ip: ctx.ip,
      });
    });
  } catch (e) {
    if (isUniqueViolation(e, "phone_number_id")) throw new AppError("CONFLICT", w.numberTaken, { phoneNumberId: [w.numberTaken] });
    throw e;
  }
}

async function credentialsFor(businessId: string): Promise<MetaCredentials> {
  const a = await withPlatform((tx) => tx.whatsappAccount.findUnique({ where: { businessId } }));
  const c = a && metaCredentials(a);
  if (!c) throw errors.precondition(w.metaIncomplete);
  return c;
}

/** Llama a Meta y convierte su error en un mensaje claro, que también queda en la configuración. */
async function withMeta<T>(businessId: string, fn: (c: MetaCredentials) => Promise<T>): Promise<T> {
  const c = await credentialsFor(businessId);
  try {
    return await fn(c);
  } catch (e) {
    if (!(e instanceof WhatsappApiError)) throw e;
    if (e.account) await withPlatform((tx) => tx.whatsappAccount.updateMany({ where: { businessId }, data: { lastError: e.reason } }));
    throw errors.precondition(`${whatsappReason(e.reason)}${e.code === null ? "" : ` (Meta ${e.code})`}`);
  }
}

/** Comprueba token y número, y suscribe la app a los avisos de la cuenta. */
export async function checkWhatsappConnection(actor: StaffActor, businessId: string, ctx: RequestContext, api: CloudApi = cloudApi) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const info = await withMeta(id, async (c) => {
    const phone = await api.phoneInfo(c);
    await api.subscribe(c);
    return phone;
  });
  await withPlatform(async (tx) => {
    await tx.whatsappAccount.update({ where: { businessId: id }, data: { ...info, lastCheckedAt: new Date(), lastError: null } });
    await audit(tx, actor, { businessId: id, action: "whatsapp.connection_checked", entityType: "business", entityId: id, ip: ctx.ip });
  });
}

/** Crea en la cuenta de Meta las plantillas que falten y guarda el estado de las dos. */
export async function syncWhatsappTemplates(actor: StaffActor, businessId: string, ctx: RequestContext, api: CloudApi = cloudApi) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const status = await withMeta(id, async (c) => {
    const existing = await api.listTemplates(c);
    const one = async (kind: AppointmentMessageKind) => {
      const tpl = TEMPLATES[kind];
      const found = existing.find((x) => x.name === tpl.name && x.language === tpl.language);
      return (found ?? (await api.createTemplate(c, { ...tpl, example: SAMPLE_PARAMS }))).status.slice(0, 40);
    };
    return { confirmationTemplateStatus: await one("CONFIRMATION"), reminderTemplateStatus: await one("REMINDER") };
  });
  await withPlatform(async (tx) => {
    await tx.whatsappAccount.update({ where: { businessId: id }, data: status });
    await audit(tx, actor, { businessId: id, action: "whatsapp.templates_synced", entityType: "business", entityId: id, metadata: status, ip: ctx.ip });
  });
}

/** Envía ya la confirmación con datos de ejemplo. El teléfono no se guarda. */
export async function sendWhatsappTest(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext, api: CloudApi = cloudApi): Promise<{ simulated: boolean }> {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const { phone } = parseInput(z.object({ phone: z.string().optional() }), input);
  const { account, country } = await withPlatform(async (tx) => ({
    account: await tx.whatsappAccount.findUnique({ where: { businessId: id } }),
    country: (await tx.business.findUnique({ where: { id }, select: { country: true } }))?.country,
  }));
  if (!country) throw errors.notFound("El negocio");
  if (!account || account.mode === "OFF") throw errors.precondition(w.modeOff);
  const n = normalizePhone(phone ?? "", country);
  if (!n.ok) throw new AppError("VALIDATION", w.reason.INVALID_PHONE, { phone: [w.reason.INVALID_PHONE] });
  const simulated = account.mode === "SIMULATED";
  if (!simulated && account.confirmationTemplateStatus !== "APPROVED") throw errors.precondition(w.reason.TEMPLATE_NOT_APPROVED);
  const send = (credentials: MetaCredentials | null) => deliver(api, { simulated, credentials, toE164: n.e164, params: SAMPLE_PARAMS }, "CONFIRMATION");

  let failure: AppError | null = null;
  let providerMessageId: string | null = null;
  try {
    providerMessageId = (simulated ? await send(null) : await withMeta(id, send)).id;
  } catch (e) {
    if (e instanceof WhatsappApiError) failure = errors.precondition(whatsappReason(e.reason)!);
    else if (e instanceof AppError) failure = e;
    else throw e;
  }
  await withPlatform(async (tx) => {
    if (providerMessageId) {
      await tx.whatsappMessage.create({ data: { businessId: id, kind: "TEST", status: "SENT", simulated, attempts: 1, providerMessageId, sentAt: new Date() } });
    }
    await audit(tx, actor, { businessId: id, action: "whatsapp.test_sent", entityType: "business", entityId: id, metadata: { simulated, ok: !failure }, ip: ctx.ip });
  });
  if (failure) throw failure;
  return { simulated };
}

/** Botón "Procesar pendientes ahora": solo los de este negocio. */
export async function processWhatsappNow(actor: StaffActor, businessId: string) {
  assertSuperAdmin(actor);
  return processWhatsappBatch({ businessId: parseInput(uuidSchema, businessId) });
}

/** Mensajes de una cita para el personal. null = el negocio no usa WhatsApp y no hay nada que mostrar. */
export async function getAppointmentWhatsapp(actor: StaffActor, businessId: string, appointmentId: string) {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    const account = await tx.whatsappAccount.findUnique({ where: { businessId }, select: { mode: true } });
    const messages = await tx.whatsappMessage.findMany({ where: { businessId, appointmentId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, select: messageSelect });
    if ((account?.mode ?? "OFF") === "OFF" && !messages.length) return null;
    return { simulatedMode: account?.mode === "SIMULATED", messages };
  });
}
