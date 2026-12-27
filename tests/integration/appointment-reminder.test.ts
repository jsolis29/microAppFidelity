import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { cancelAppointment, createAppointment, rescheduleAppointment, updateAppointment } from "@/server/modules/barbershop/agenda-service";
import { getAppointmentReminder, openAppointmentReminder } from "@/server/modules/barbershop/reminder-service";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { addContactExclusion } from "@/server/modules/messaging/exclusions";
import { campaignSendHistory, segmentReachTx } from "@/server/modules/messaging/segments";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);

async function setup() {
  const t = await createTenantWithStaff({ name: "Barbería Recordatorio", category: "BARBERSHOP" });
  await withPlatform((tx) =>
    tx.business.update({ where: { id: t.business.id }, data: { country: "CR", timezone: TZ, address: "Avenida 2, San José", phone: "2222-3333" } }),
  );
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const joinCtx = { ...ctx, ip: `reminder-${key().slice(2, 12)}` };
  const email = `rec-${key().slice(2, 12)}@test.local`;
  const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Luis Andrés Mora", email, phone: "8888-1234", acceptTerms: true }, joinCtx, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
  return { ...t, carlos, corte, profileId: card.profileId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

let slot = 0;
/** Cada cita en un horario distinto (día 2, desde las 8:00 cada 30 min). */
function book(t: Setup, who: Record<string, unknown>) {
  const n = slot++;
  return createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(2 + Math.floor(n / 20)), 8 + Math.floor((n % 20) / 2), (n % 2) * 30).toISOString(), ...who }, ctx);
}

const reminderEvents = (t: Setup, appointmentId: string) =>
  withTenant(t.business.id, (tx) => tx.appointmentEvent.findMany({ where: { appointmentId, type: "REMINDER_OPENED" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));
const reminderAudits = (t: Setup, appointmentId: string) =>
  withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: appointmentId, action: "appointment.reminder_opened" }, orderBy: { createdAt: "asc" } }));
const textOf = (url: string) => new URL(url).searchParams.get("text") ?? "";

describe("Recordatorio de cita por WhatsApp (INC-13)", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("invitado: enlace wa.me con el teléfono normalizado y el texto fijo; registra evento y auditoría sin teléfono ni texto", async () => {
    const a = await book(t, { guestName: "Pedro Jiménez", guestPhone: "8777-0000" });
    const preview = await getAppointmentReminder(t.owner, t.business.id, a.id);
    expect(preview).toMatchObject({ eligible: true, problem: null, source: "GUEST", phoneLabel: "+506 8777 0000", landline: false, lastOpenedAt: null });

    const r = await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    expect(r.url.startsWith("https://wa.me/50687770000?text=")).toBe(true);
    const text = textOf(r.url);
    expect(text).toBe(preview.text);
    expect(text).toContain("Hola Pedro, te recordamos tu cita en Barbería Recordatorio:");
    expect(text).toContain("Corte con Carlos");
    expect(text).toContain("a las 08:00");
    expect(text).toContain("Dirección: Avenida 2, San José");
    expect(text).toContain("Teléfono: +506 2222 3333");
    expect(text).not.toContain("Jiménez");

    const events = await reminderEvents(t, a.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: t.owner.userId, data: { source: "GUEST" } });
    const audits = await reminderAudits(t, a.id);
    expect(audits).toHaveLength(1);
    const meta = JSON.stringify(audits[0]!.metadata);
    expect(meta).not.toMatch(/8777|50687770000|Hola|Pedro/);
    expect(audits[0]!.metadata).toEqual({ source: "GUEST", repeat: false });
    expect(JSON.stringify(events[0]!.data)).not.toMatch(/8777|Hola/);

    // Abrir otra vez se permite: agrega otro evento y se audita como repetición.
    await openAppointmentReminder(t.employee, t.business.id, a.id, ctx);
    expect(await reminderEvents(t, a.id)).toHaveLength(2);
    expect((await reminderAudits(t, a.id))[1]!.metadata).toEqual({ source: "GUEST", repeat: true });
    const after = await getAppointmentReminder(t.owner, t.business.id, a.id);
    expect(after.lastOpenedAt).not.toBeNull();
    expect(after.lastOpenedByName).toBe(t.employee.name.slice(0, 120));
  });

  it("cliente registrado: usa el teléfono E.164 del perfil y su primer nombre", async () => {
    const a = await book(t, { profileId: t.profileId });
    const r = await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    expect(r.url.startsWith("https://wa.me/50688881234?text=")).toBe(true);
    expect(textOf(r.url)).toContain("Hola Luis,");
    expect((await reminderEvents(t, a.id))[0]!.data).toEqual({ source: "PROFILE" });
  });

  it("el teléfono del perfil manda sobre cualquier otro dato y un perfil anonimizado no se contacta", async () => {
    await withPlatform((tx) => tx.customerBusinessProfile.update({ where: { id: t.profileId }, data: { phoneE164: "+50661112222" } }));
    const a = await book(t, { profileId: t.profileId });
    expect((await openAppointmentReminder(t.owner, t.business.id, a.id, ctx)).url).toContain("wa.me/50661112222?");
    await withPlatform((tx) => tx.customerBusinessProfile.update({ where: { id: t.profileId }, data: { phoneE164: "+50688881234" } }));

    const t2 = await setup();
    const b = await book(t2, { profileId: t2.profileId });
    await withPlatform((tx) => tx.customerBusinessProfile.update({ where: { id: t2.profileId }, data: { anonymizedAt: new Date() } }));
    expect((await getAppointmentReminder(t2.owner, t2.business.id, b.id)).problem).toBe("ANONYMIZED");
    await expect(openAppointmentReminder(t2.owner, t2.business.id, b.id, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("solo citas pendientes o confirmadas que no empezaron", async () => {
    const cancelled = await book(t, { guestName: "Ana", guestPhone: "87771111" });
    await cancelAppointment(t.owner, t.business.id, cancelled.id, { expectedStatus: "PENDING", expectedStartsAt: cancelled.startsAt.toISOString() }, ctx);
    expect((await getAppointmentReminder(t.owner, t.business.id, cancelled.id)).problem).toBe("NOT_ACTIVE");
    await expect(openAppointmentReminder(t.owner, t.business.id, cancelled.id, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const soon = await book(t, { guestName: "Ana", guestPhone: "87771111" });
    const justBefore = new Date(soon.startsAt.getTime() - 60_000);
    expect((await openAppointmentReminder(t.owner, t.business.id, soon.id, ctx, justBefore)).url).toContain("wa.me/50687771111");
    for (const now of [soon.startsAt, new Date(soon.startsAt.getTime() + 60_000)]) {
      expect((await getAppointmentReminder(t.owner, t.business.id, soon.id, now)).problem).toBe("PAST");
      await expect(openAppointmentReminder(t.owner, t.business.id, soon.id, ctx, now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    expect(await reminderEvents(t, cancelled.id)).toHaveLength(0);
    expect(await reminderEvents(t, soon.id)).toHaveLength(1);
  });

  it("teléfono inválido o ausente bloquea; un fijo se permite con aviso", async () => {
    const invalid = await book(t, { guestName: "Raro", guestPhone: "1234" });
    expect(await getAppointmentReminder(t.owner, t.business.id, invalid.id)).toMatchObject({ eligible: false, problem: "INVALID_PHONE", text: null, phoneLabel: null });
    await expect(openAppointmentReminder(t.owner, t.business.id, invalid.id, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const none = await book(t, { guestName: "Sin teléfono" });
    expect((await getAppointmentReminder(t.owner, t.business.id, none.id)).problem).toBe("NO_PHONE");

    const landline = await book(t, { guestName: "Fijo", guestPhone: "2255-0000" });
    expect(await getAppointmentReminder(t.owner, t.business.id, landline.id)).toMatchObject({ eligible: true, landline: true });
    expect(await reminderEvents(t, invalid.id)).toHaveLength(0);
  });

  it('un número en "no contactar" bloquea el recordatorio (aunque no sea marketing)', async () => {
    const a = await book(t, { guestName: "Marta", guestPhone: "8666 5555" });
    await addContactExclusion(t.owner, t.business.id, { phone: "+50686665555", reason: "CUSTOMER_REQUEST" }, ctx);
    const preview = await getAppointmentReminder(t.owner, t.business.id, a.id);
    expect(preview).toMatchObject({ eligible: false, problem: "NO_CONTACT", text: null });
    expect(preview.problemMessage).toMatch(/no contactar/);
    await expect(openAppointmentReminder(t.employee, t.business.id, a.id, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await reminderEvents(t, a.id)).toHaveLength(0);
    expect(await reminderAudits(t, a.id)).toHaveLength(0);
  });

  it("permisos: dueño, gerente y empleado sí; super admin no; otro negocio responde NOT_FOUND", async () => {
    const a = await book(t, { guestName: "Iván", guestPhone: "87772222" });
    const m = await createTestUser();
    await addMember(t.business.id, m.id, "MANAGER");
    const manager = await actorFor(m.id);
    for (const actor of [t.owner, manager, t.employee]) await expect(openAppointmentReminder(actor, t.business.id, a.id, ctx)).resolves.toBeTruthy();

    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    await expect(openAppointmentReminder(admin, t.business.id, a.id, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getAppointmentReminder(admin, t.business.id, a.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = await createTenantWithStaff({ category: "BARBERSHOP" });
    // Personal de otro negocio con el negocio ajeno: sin membresía → NOT_FOUND (no se revela que existe).
    await expect(openAppointmentReminder(other.owner, t.business.id, a.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Con su propio negocio y el id de una cita ajena (IDOR): NOT_FOUND, y RLS tampoco deja verla.
    await expect(openAppointmentReminder(other.owner, other.business.id, a.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getAppointmentReminder(other.owner, other.business.id, a.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await withTenant(other.business.id, (tx) => tx.appointmentEvent.count({ where: { appointmentId: a.id } }))).toBe(0);
    expect(await reminderEvents(t, a.id)).toHaveLength(3);
  });

  it("B-1: reprogramar o cambiar el cliente después de abrir desactualiza el recordatorio; cambiar notas no", async () => {
    const preview = () => getAppointmentReminder(t.owner, t.business.id, a.id);
    const a = await book(t, { guestName: "Rosa", guestPhone: "87774444" });
    expect((await preview()).lastOpenedStale).toBeNull();
    await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    expect((await preview()).lastOpenedStale).toBeNull();

    await updateAppointment(t.owner, t.business.id, a.id, { notes: "Trae su propia navaja" }, ctx);
    expect((await preview()).lastOpenedStale).toBeNull();

    await rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(5), 15).toISOString() }, ctx);
    expect((await preview()).lastOpenedStale).toBe("RESCHEDULED");
    expect(textOf((await openAppointmentReminder(t.owner, t.business.id, a.id, ctx)).url)).toContain("a las 15:00");
    expect((await preview()).lastOpenedStale).toBeNull();

    await updateAppointment(t.owner, t.business.id, a.id, { guestName: "Laura", guestPhone: "87775555" }, ctx);
    const changed = await preview();
    expect(changed.lastOpenedStale).toBe("CUSTOMER_CHANGED");
    expect(changed.lastOpenedAt).not.toBeNull();
    await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    expect((await preview()).lastOpenedStale).toBeNull();
  });

  it("N-8: recordar a un invitado no mete su teléfono en segmentos, contactables ni historial de envíos", async () => {
    const guestPhone = "+50687773333";
    const reach = () => withTenant(t.business.id, (tx) => segmentReachTx(tx, t.business.id, { segment: "ALL" }, new Date()));
    const before = await reach();
    const a = await book(t, { guestName: "Invitado N8", guestPhone: "8777 3333" });
    await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    await openAppointmentReminder(t.owner, t.business.id, a.id, ctx);
    const after = await reach();
    expect(after.segment).toBe(before.segment);
    expect(after.contactables).toBe(before.contactables);
    expect([...after.contactableProfileIds].sort()).toEqual([...before.contactableProfileIds].sort());
    await withTenant(t.business.id, async (tx) => {
      expect(await tx.customerBusinessProfile.count({ where: { businessId: t.business.id, phoneE164: guestPhone } })).toBe(0);
      expect(await tx.consentRecord.count({ where: { businessId: t.business.id, phoneE164: guestPhone } })).toBe(0);
      expect(await tx.campaignRecipient.count({ where: { businessId: t.business.id, phoneE164: guestPhone } })).toBe(0);
      // No cuenta para el límite de frecuencia de marketing.
      expect((await campaignSendHistory.sendsByPhone(tx, t.business.id, [guestPhone], new Date(0))).get(guestPhone) ?? []).toHaveLength(0);
    });
  });
});
