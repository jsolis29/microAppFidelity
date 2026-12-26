import { createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { resetEnvCache } from "@/server/env";
import type { StaffActor } from "@/server/auth/rbac";
import { cancelAppointment, confirmAppointment, createAppointment, rescheduleAppointment } from "@/server/modules/barbershop/agenda-service";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { WhatsappApiError, type CloudApi } from "@/server/modules/whatsapp/cloud-api";
import { processWhatsappBatch } from "@/server/modules/whatsapp/dispatch";
import { TEMPLATES } from "@/server/modules/whatsapp/domain";
import { checkWhatsappConnection, getAppointmentWhatsapp, getWhatsappForAdmin, saveWhatsappCredentials, saveWhatsappSettings, sendWhatsappTest, syncWhatsappTemplates } from "@/server/modules/whatsapp/service";
import { receiveWebhook, verifyWebhook } from "@/server/modules/whatsapp/webhook";
import { actorFor, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

const TZ = "America/Costa_Rica";
const HOUR = 3_600_000;
const at = (days: number, h: number) => zonedTimeToUtc(addDaysToDate(todayIn(TZ), days), h * 60, TZ);
const TOKEN = "EAAtoken-de-prueba-1234567890";
const SECRET = "0123456789abcdef0123456789abcdef";

let admin: StaffActor;
beforeAll(async () => {
  vi.stubEnv("MESSAGING_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  resetEnvCache();
  admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  resetEnvCache();
  await disconnectPrisma();
});

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP", name: "Sirius" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ, country: "CR" } }));
  const pro = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, pro.id, { shifts: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" })) }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  return { ...t, pro, corte };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const book = (t: Setup, startsAt: Date, extra: Record<string, unknown> = {}) =>
  createAppointment(t.owner, t.business.id, { professionalId: t.pro.id, serviceId: t.corte.id, startsAt: startsAt.toISOString(), guestName: "Ana Mora", guestPhone: "8888-1234", confirmed: "on", ...extra }, ctx);
const settings = (t: Setup, extra: Record<string, unknown> = {}) => saveWhatsappSettings(admin, t.business.id, { mode: "SIMULATED", confirmationEnabled: "on", reminderEnabled: "on", reminderHours: "24", ...extra }, ctx);
const run = (t: Setup, now: Date = new Date(), api?: CloudApi) => processWhatsappBatch({ businessId: t.business.id, now, api });
const messages = (t: Setup, appointmentId?: string) => withTenant(t.business.id, (tx) => tx.whatsappMessage.findMany({ where: { appointmentId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));
const account = (t: Setup) => withPlatform((tx) => tx.whatsappAccount.findUniqueOrThrow({ where: { businessId: t.business.id } }));

let digits = 0;
function fakeApi(over: Partial<CloudApi> = {}) {
  let n = 0;
  return {
    sendTemplate: vi.fn(async () => ({ id: `wamid.${randomBytes(6).toString("hex")}.${n++}` })),
    phoneInfo: vi.fn(async () => ({ displayPhone: "+1 555-0100", verifiedName: "Test Number" })),
    subscribe: vi.fn(async () => {}),
    listTemplates: vi.fn(async () => [{ name: TEMPLATES.CONFIRMATION.name, language: "es", status: "APPROVED" }]),
    createTemplate: vi.fn(async () => ({ status: "APPROVED" })),
    ...over,
  } satisfies CloudApi;
}
/** Negocio en modo real con credenciales ficticias y plantillas aprobadas; Meta es un doble de prueba. */
async function setupMeta() {
  const t = await setup();
  const ids = { phoneNumberId: `1000000${++digits}`, wabaId: `2000000${digits}` };
  await saveWhatsappCredentials(admin, t.business.id, { ...ids, accessToken: TOKEN, appSecret: SECRET }, ctx);
  await syncWhatsappTemplates(admin, t.business.id, ctx, fakeApi());
  await settings(t, { mode: "META" });
  return { ...t, ...ids };
}

describe("modo simulado", () => {
  let t: Setup;
  beforeEach(async () => {
    t = await setup();
  });

  it("apagado no crea mensajes; simulado confirma y avanza a entregado y leído sin llamar a Meta", async () => {
    await book(t, at(3, 9));
    expect(await messages(t)).toHaveLength(0);
    await settings(t);
    const a = await book(t, at(3, 10));
    const api = fakeApi();
    expect(await run(t, new Date(), api)).toMatchObject({ sent: 1 });
    expect((await messages(t, a.id))[0]).toMatchObject({ kind: "CONFIRMATION", status: "SENT", simulated: true });
    await run(t, new Date(), api);
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "DELIVERED" });
    await run(t, new Date(), api);
    const [m] = await messages(t, a.id);
    expect(m).toMatchObject({ status: "READ", attempts: 1 });
    expect(m!.deliveredAt && m!.readAt).toBeTruthy();
    expect(api.sendTemplate).not.toHaveBeenCalled();
  });

  it("una cita pendiente se confirma por WhatsApp solo cuando el negocio la confirma", async () => {
    await settings(t);
    const a = await book(t, at(3, 9), { confirmed: undefined });
    expect(await messages(t, a.id)).toHaveLength(0);
    await confirmAppointment(t.owner, t.business.id, a.id, {}, ctx);
    await confirmAppointment(t.owner, t.business.id, a.id, {}, ctx);
    expect(await messages(t, a.id)).toHaveLength(1);
  });

  it("recordatorio: una vez, a su hora; al mover la cita corresponde otro y al cancelarla ninguno", async () => {
    await settings(t);
    const start = at(5, 9);
    const a = await book(t, start);
    const cancelled = await book(t, at(5, 10));
    await cancelAppointment(t.owner, t.business.id, cancelled.id, {}, ctx);
    await run(t);
    expect(await run(t, new Date(start.getTime() - 25 * HOUR))).toMatchObject({ reminders: 0 });
    const due = new Date(start.getTime() - 23 * HOUR);
    expect(await run(t, due)).toMatchObject({ reminders: 1, sent: 1 });
    expect(await run(t, due)).toMatchObject({ reminders: 0, sent: 0 });
    const moved = at(8, 9);
    await rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.pro.id, serviceId: t.corte.id, startsAt: moved.toISOString() }, ctx);
    expect(await run(t, new Date(moved.getTime() - 5 * HOUR))).toMatchObject({ reminders: 1, sent: 1 });
    expect((await messages(t, a.id)).filter((m) => m.kind === "REMINDER")).toHaveLength(2);
  });

  it("no recuerda una cita agendada dentro del mismo plazo del recordatorio", async () => {
    await settings(t, { reminderHours: "48" });
    const a = await book(t, at(1, 12));
    expect(await run(t)).toMatchObject({ reminders: 0, sent: 1 });
    expect(await messages(t, a.id)).toHaveLength(1);
  });

  it("una serie envía una sola confirmación y un recordatorio por cita", async () => {
    await settings(t);
    const first = await book(t, at(3, 9), { repeatWeeks: "1", repeatMonths: "1" });
    expect(await messages(t)).toHaveLength(1);
    await run(t);
    const all = await withTenant(t.business.id, (tx) => tx.appointment.findMany({ where: { seriesId: first.seriesId }, orderBy: { startsAt: "asc" } }));
    for (const a of all.slice(0, 2)) expect(await run(t, new Date(a.startsAt.getTime() - HOUR))).toMatchObject({ reminders: 1 });
  });

  it("si la cita se cancela o se mueve antes del envío, la confirmación no sale", async () => {
    await settings(t);
    const a = await book(t, at(3, 9));
    await cancelAppointment(t.owner, t.business.id, a.id, {}, ctx);
    expect(await run(t)).toMatchObject({ sent: 0, skipped: 1 });
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "SKIPPED", reason: "APPOINTMENT_CHANGED" });
  });

  it("explica por qué no envía: sin teléfono, «no contactar» o negocio sin suscripción", async () => {
    await settings(t);
    const noPhone = await book(t, at(3, 9), { guestPhone: undefined });
    const blocked = await book(t, at(3, 10), { guestPhone: "8777-1234" });
    await withTenant(t.business.id, (tx) => tx.contactExclusion.create({ data: { businessId: t.business.id, phoneE164: "+50687771234", reason: "CUSTOMER_REQUEST" } }));
    const fails = await book(t, at(3, 11), { guestPhone: "8888-0000" });
    await run(t);
    expect((await messages(t, noPhone.id))[0]).toMatchObject({ status: "SKIPPED", reason: "NO_PHONE" });
    expect((await messages(t, blocked.id))[0]).toMatchObject({ status: "SKIPPED", reason: "NO_CONTACT" });
    expect((await messages(t, fails.id))[0]).toMatchObject({ status: "FAILED", reason: "NOT_ON_WHATSAPP" });
    const late = await book(t, at(3, 12));
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { paidUntil: new Date(Date.now() - 1000) } }));
    expect(await run(t, new Date(late.startsAt.getTime() - HOUR))).toMatchObject({ reminders: 0, skipped: 1 });
    expect((await messages(t, late.id))[0]).toMatchObject({ reason: "BUSINESS_INACTIVE" });
  });

  it("dos procesos a la vez no envían dos veces", async () => {
    await settings(t);
    for (const h of [9, 10, 11, 12]) await book(t, at(3, h));
    const r = await Promise.all([run(t), run(t), run(t)]);
    expect(r.reduce((s, x) => s + x.sent, 0)).toBe(4);
    const due = new Date(at(3, 9).getTime() - HOUR);
    const r2 = await Promise.all([run(t, due), run(t, due)]);
    expect(r2.reduce((s, x) => s + x.sent, 0)).toBe(4);
  });
});

describe("configuración", () => {
  it("solo el super admin la ve y la cambia", async () => {
    const t = await setup();
    for (const actor of [t.owner, t.employee]) {
      await expect(getWhatsappForAdmin(actor, t.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(saveWhatsappSettings(actor, t.business.id, { mode: "SIMULATED", reminderHours: "24" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(saveWhatsappCredentials(actor, t.business.id, {}, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("el modo real exige los datos de Meta; el token y la clave se guardan cifrados y nunca se devuelven", async () => {
    const t = await setup();
    await expect(settings(t, { mode: "META" })).rejects.toMatchObject({ code: "VALIDATION" });
    const ids = { phoneNumberId: "99900011", wabaId: "99900022" };
    await expect(saveWhatsappCredentials(admin, t.business.id, ids, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await saveWhatsappCredentials(admin, t.business.id, { ...ids, accessToken: TOKEN, appSecret: SECRET }, ctx);
    const saved = await account(t);
    await saveWhatsappCredentials(admin, t.business.id, ids, ctx);
    expect((await account(t)).accessTokenEnc).toBe(saved.accessTokenEnc);
    const audits = await withPlatform((tx) => tx.auditLog.findMany({ where: { businessId: t.business.id } }));
    const view = await getWhatsappForAdmin(admin, t.business.id);
    expect(view).toMatchObject({ hasAccessToken: true, hasAppSecret: true });
    for (const x of [saved, view, audits]) {
      expect(JSON.stringify(x)).not.toContain(TOKEN);
      expect(JSON.stringify(x)).not.toContain(SECRET);
    }
    const other = await setup();
    await expect(saveWhatsappCredentials(admin, other.business.id, { ...ids, accessToken: TOKEN, appSecret: SECRET }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("probar conexión guarda el número; un token rechazado queda avisado", async () => {
    const t = await setupMeta();
    const api = fakeApi();
    await checkWhatsappConnection(admin, t.business.id, ctx, api);
    expect(api.subscribe).toHaveBeenCalledOnce();
    expect(await account(t)).toMatchObject({ displayPhone: "+1 555-0100", lastError: null });
    const bad = fakeApi({ phoneInfo: async () => Promise.reject(new WhatsappApiError("AUTH", false, true, 190)) });
    await expect(checkWhatsappConnection(admin, t.business.id, ctx, bad)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await account(t)).lastError).toBe("AUTH");
  });

  it("crea solo las plantillas que faltan", async () => {
    const t = await setupMeta();
    const api = fakeApi({ createTemplate: vi.fn(async () => ({ status: "PENDING" })) });
    await syncWhatsappTemplates(admin, t.business.id, ctx, api);
    expect(api.createTemplate).toHaveBeenCalledOnce();
    expect(await account(t)).toMatchObject({ confirmationTemplateStatus: "APPROVED", reminderTemplateStatus: "PENDING" });
  });

  it("mensaje de prueba: simulado no llama a Meta y el teléfono no se guarda", async () => {
    const t = await setup();
    await expect(sendWhatsappTest(admin, t.business.id, { phone: "88881234" }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await settings(t);
    const api = fakeApi();
    expect(await sendWhatsappTest(admin, t.business.id, { phone: "88881234" }, ctx, api)).toEqual({ simulated: true });
    expect(api.sendTemplate).not.toHaveBeenCalled();
    const rows = await messages(t);
    expect(rows).toMatchObject([{ kind: "TEST", simulated: true }]);
    expect(JSON.stringify(rows)).not.toContain("88881234");
  });
});

describe("modo Meta (con un doble de prueba)", () => {
  it("usa las credenciales del propio negocio y guarda el identificador", async () => {
    const t = await setupMeta();
    const a = await book(t, at(3, 9));
    const api = fakeApi();
    await run(t, new Date(), api);
    expect(api.sendTemplate).toHaveBeenCalledWith(
      { wabaId: t.wabaId, phoneNumberId: t.phoneNumberId, accessToken: TOKEN },
      expect.objectContaining({ toE164: "+50688881234", name: TEMPLATES.CONFIRMATION.name, params: expect.arrayContaining(["Ana", "Sirius", "Corte", "Carlos", "09:00"]) }),
    );
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "SENT", simulated: false, providerMessageId: expect.stringMatching(/^wamid/) });
  });

  it("reintenta lo temporal con espera y se rinde al quinto intento; lo permanente falla de una vez", async () => {
    const t = await setupMeta();
    const a = await book(t, at(3, 9));
    const busy = fakeApi({ sendTemplate: vi.fn(async () => Promise.reject(new WhatsappApiError("RATE_LIMIT", true, false, 130429))) });
    let now = new Date();
    await run(t, now, busy);
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "QUEUED", attempts: 1, reason: "RATE_LIMIT" });
    await run(t, now, busy);
    expect(busy.sendTemplate).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 6; i++) await run(t, (now = new Date(now.getTime() + HOUR)), busy);
    expect(busy.sendTemplate).toHaveBeenCalledTimes(5);
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "FAILED", attempts: 5 });

    const b = await book(t, at(4, 9));
    await run(t, new Date(), fakeApi({ sendTemplate: async () => Promise.reject(new WhatsappApiError("AUTH", false, true, 190)) }));
    expect((await messages(t, b.id))[0]).toMatchObject({ status: "FAILED", reason: "AUTH", providerErrorCode: 190 });
    expect((await account(t)).lastError).toBe("AUTH");
  });

  it("un envío interrumpido no se repite", async () => {
    const t = await setupMeta();
    const a = await book(t, at(3, 9));
    await withPlatform((tx) => tx.whatsappMessage.updateMany({ where: { appointmentId: a.id }, data: { status: "SENDING", lockedUntil: new Date(Date.now() - 1000) } }));
    const api = fakeApi();
    await run(t, new Date(), api);
    expect(api.sendTemplate).not.toHaveBeenCalled();
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "FAILED", reason: "UNKNOWN_RESULT" });
  });

  it("webhook: verificación, firma, avance sin retroceder y aislamiento entre negocios", async () => {
    const t = await setupMeta();
    const other = await setupMeta();
    const a = await book(t, at(3, 9));
    await run(t, new Date(), fakeApi());
    const wamid = (await messages(t, a.id))[0]!.providerMessageId!;
    const { verifyToken } = await account(t);
    const q = (token: string) => new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "42" });
    expect(await verifyWebhook(t.business.id, q(verifyToken))).toBe("42");
    expect(await verifyWebhook(t.business.id, q("otro"))).toBeNull();
    expect(await verifyWebhook("no-uuid", q(verifyToken))).toBeNull();

    const send = (businessId: string, status: string, phoneNumberId: string, secret = SECRET) => {
      const raw = JSON.stringify({ entry: [{ id: t.wabaId, changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, statuses: [{ id: wamid, status, timestamp: "1900000000" }] } }] }] });
      return receiveWebhook(businessId, raw, `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
    };
    const status = async () => (await messages(t, a.id))[0]!.status;
    expect(await send(t.business.id, "read", t.phoneNumberId, "falsa")).toBe(false);
    expect(await send(other.business.id, "read", other.phoneNumberId)).toBe(true);
    expect(await status()).toBe("SENT");
    expect(await send(t.business.id, "read", t.phoneNumberId)).toBe(true);
    await send(t.business.id, "delivered", t.phoneNumberId);
    await send(t.business.id, "failed", t.phoneNumberId);
    expect(await status()).toBe("READ");
  });

  it("webhook: la plantilla rechazada detiene los envíos", async () => {
    const t = await setupMeta();
    const raw = JSON.stringify({ entry: [{ id: t.wabaId, changes: [{ field: "message_template_status_update", value: { event: "REJECTED", message_template_name: TEMPLATES.CONFIRMATION.name } }] }] });
    await receiveWebhook(t.business.id, raw, `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`);
    const a = await book(t, at(3, 9));
    const api = fakeApi();
    await run(t, new Date(), api);
    expect(api.sendTemplate).not.toHaveBeenCalled();
    expect((await messages(t, a.id))[0]).toMatchObject({ status: "SKIPPED", reason: "TEMPLATE_NOT_APPROVED" });
  });
});

it("aislamiento: otro negocio no ve la configuración ni los mensajes, y sin contexto RLS no se lee nada", async () => {
  const t = await setup();
  const other = await setup();
  await settings(t);
  const a = await book(t, at(3, 9));
  expect(await getAppointmentWhatsapp(t.owner, t.business.id, a.id)).toMatchObject({ simulatedMode: true, messages: [{ status: "QUEUED" }] });
  await expect(getAppointmentWhatsapp(other.owner, t.business.id, a.id)).rejects.toMatchObject({ code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/) });
  expect(await withTenant(other.business.id, (tx) => tx.whatsappMessage.count({ where: { businessId: t.business.id } }))).toBe(0);
  expect(await withTenant(other.business.id, (tx) => tx.whatsappAccount.count({ where: { businessId: t.business.id } }))).toBe(0);
  expect(await prismaBase().whatsappMessage.count()).toBe(0);
  expect(await prismaBase().whatsappAccount.count()).toBe(0);
});
