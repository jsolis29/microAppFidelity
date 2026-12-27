/**
 * INC-05: sello al completar la cita (OFF / OFFER / AUTO), idempotencia por cita (`appt_<id>`),
 * negaciones sin deshacer la asistencia, wallets en la misma transacción y visitas por día.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp, getCardForStaff, redeemReward } from "@/server/modules/loyalty/service";
import { completeAppointment, createAppointment, getAgendaDay, getAppointment, markNoShow, registerWalkIn, voidAttendance } from "@/server/modules/barbershop/agenda-service";
import {
  getAppointmentStampSettings,
  hasAppointmentStampToday,
  stampAppointment,
  updateAppointmentStampSettings,
} from "@/server/modules/barbershop/appointment-stamp-service";
import { appointmentStampKey } from "@/server/modules/barbershop/appointment-stamps";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { getCustomerVisits } from "@/server/modules/barbershop/visits";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);

async function joinCustomer(slug: string, programId: string, name = "Marta Cliente") {
  const tag = key().slice(2, 14);
  const joined = await joinProgram(slug, programId, { cedula: cedula(), name, email: `sello-${tag}@test.local`, acceptTerms: true }, { ...ctx, ip: `sello-${tag}` }, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  return joined.cardId;
}

async function setup(opts: { cooldownSeconds?: number } = {}) {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform(async (tx) => {
    await tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } });
    if (opts.cooldownSeconds !== undefined) {
      await tx.businessSettings.upsert({
        where: { businessId: t.business.id },
        create: { businessId: t.business.id, stampCooldownSeconds: opts.cooldownSeconds },
        update: { stampCooldownSeconds: opts.cooldownSeconds },
      });
    }
  });
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const cardId = await joinCustomer(t.business.slug, program.id);
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }));
  return { ...t, carlos, corte, program, profileId: card.profileId, cardId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const setMode = (t: Setup, mode: "OFF" | "OFFER" | "AUTO", extra: Record<string, unknown> = {}) =>
  updateAppointmentStampSettings(t.owner, t.business.id, { mode, ...extra }, ctx);

let slot = 0;
/** Cada cita en un horario distinto (día 2, de 8:00 en adelante, cada 30 min) para no chocar. */
async function bookFor(t: Setup, profileId: string | null = t.profileId) {
  const n = slot++ % 24;
  const startsAt = at(day(2), 8 + Math.floor(n / 2), (n % 2) * 30);
  const customer = profileId ? { profileId } : { guestName: "Invitado" };
  return createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: startsAt.toISOString(), ...customer }, ctx);
}
const complete = (t: Setup, a: { id: string; startsAt: Date }, actor = t.employee) => completeAppointment(actor, t.business.id, a.id, {}, ctx, a.startsAt);

const apptStamps = (t: Setup, appointmentId: string) =>
  withTenant(t.business.id, (tx) => tx.stampTransaction.findMany({ where: { businessId: t.business.id, idempotencyKey: appointmentStampKey(appointmentId) } }));
const stampCount = async (t: Setup, cardId = t.cardId) =>
  (await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }))).stampCount;

describe("Configuración del sello por cita", () => {
  let t: Setup;
  let other: Setup;
  beforeAll(async () => {
    t = await setup();
    other = await setup();
  });

  it("por defecto OFFER, sin programa fijo y sin emitir tarjetas", async () => {
    expect(await getAppointmentStampSettings(t.employee, t.business.id)).toMatchObject({ mode: "OFFER", programId: null, autoIssueCard: false });
  });

  it("solo OWNER/MANAGER la cambian; el programa debe ser de este negocio y estar activo", async () => {
    await expect(setMode(t, "AUTO").then(() => updateAppointmentStampSettings(t.employee, t.business.id, { mode: "OFF" }, ctx))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setMode(t, "AUTO", { programId: other.program.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const draft = await createActiveProgram(t.owner, t.business.id, { name: "Borrador", status: "DRAFT" });
    await expect(setMode(t, "AUTO", { programId: draft.id })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(updateAppointmentStampSettings(t.owner, t.business.id, { mode: "SIEMPRE" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    const saved = await setMode(t, "AUTO", { programId: t.program.id, autoIssueCard: "on" });
    expect(saved).toEqual({ mode: "AUTO", programId: t.program.id, autoIssueCard: true });
  });
});

describe("Modo AUTO", () => {
  it("completar da exactamente 1 sello con la clave appt_<id>; dos completados concurrentes, 1 sello", async () => {
    const t = await setup();
    await setMode(t, "AUTO");
    const a = await bookFor(t);
    const [r1, r2] = await Promise.all([complete(t, a), complete(t, a)]);
    expect(r1.stampStatus).toBe("GRANTED");
    expect(r2.stampStatus).toBe("GRANTED");
    const rows = await apptStamps(t, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "STAMP", delta: 1, cardId: t.cardId, idempotencyKey: `appt_${a.id.replace(/-/g, "")}` });
    expect(r1.stampTransactionId).toBe(rows[0]!.id);
    expect(await stampCount(t)).toBe(1);
    // "Dar sello" después: mismo sello (replayed), sin sumar otro.
    const again = await stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt);
    expect(again).toMatchObject({ status: "GRANTED", replayed: true, transactionId: rows[0]!.id });
    expect(await stampCount(t)).toBe(1);
    // La auditoría del sello anota la cita.
    const auditRow = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { businessId: t.business.id, action: "stamp.added" } }));
    expect(auditRow?.metadata).toMatchObject({ appointmentId: a.id });
  });

  it("con pases de wallet, el evento de sincronización se crea en la misma transacción", async () => {
    const t = await setup();
    await setMode(t, "AUTO");
    await withTenant(t.business.id, (tx) => tx.walletPass.create({ data: { businessId: t.business.id, cardId: t.cardId, platform: "GOOGLE", externalId: `scg_${key()}` } }));
    await withPlatform((tx) => tx.walletSyncEvent.deleteMany({ where: { cardId: t.cardId } }));
    const a = await bookFor(t);
    await complete(t, a);
    const events = await withPlatform((tx) => tx.walletSyncEvent.findMany({ where: { cardId: t.cardId } }));
    expect(events).toHaveLength(1);
    expect(events[0]!.reason).toBe("stamp_added");
  });

  it("enfriamiento: la cita queda COMPLETED con DENIED; el reintento no duplica", async () => {
    const t = await setup({ cooldownSeconds: 600 });
    await setMode(t, "AUTO");
    await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: key() }, ctx);
    const a = await bookFor(t);
    const done = await complete(t, a);
    expect(done).toMatchObject({ status: "COMPLETED", stampStatus: "DENIED", stampDenialReason: "COOLDOWN", stampTransactionId: null });
    expect(await apptStamps(t, a.id)).toHaveLength(0);
    // El reintento inmediato vuelve a negarse (sigue en enfriamiento), sin error y sin sello.
    expect(await stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt)).toMatchObject({ status: "DENIED", reason: "COOLDOWN" });
    expect(await stampCount(t)).toBe(1);
  });

  it("recompensa pendiente: DENIED; tras canjear, el reintento con la misma clave da el sello", async () => {
    const t = await setup({ cooldownSeconds: 0 });
    await setMode(t, "AUTO");
    for (let i = 0; i < 3; i++) await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: key() }, ctx);
    const a = await bookFor(t);
    const done = await complete(t, a);
    expect(done).toMatchObject({ status: "COMPLETED", stampStatus: "DENIED", stampDenialReason: "REWARD_PENDING" });
    const card = await getCardForStaff(t.employee, t.business.id, t.cardId);
    await redeemReward(t.employee, t.business.id, { rewardId: card.rewards[0]!.id, idempotencyKey: key() }, ctx);
    const retry = await stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt);
    expect(retry).toMatchObject({ status: "GRANTED", replayed: false, stampCount: 1 });
    expect(await apptStamps(t, a.id)).toHaveLength(1);
    expect(await getAppointment(t.owner, t.business.id, a.id)).toMatchObject({ stampStatus: "GRANTED", stampDenialReason: null });
  });

  it("invitado: NOT_APPLICABLE y sin sello; la llegada sin cita con cliente sí sella", async () => {
    const t = await setup();
    await setMode(t, "AUTO");
    const g = await bookFor(t, null);
    expect(await complete(t, g)).toMatchObject({ stampStatus: "NOT_APPLICABLE", stampDenialReason: "GUEST" });
    expect(await stampAppointment(t.employee, t.business.id, g.id, ctx, g.startsAt)).toMatchObject({ status: "NOT_APPLICABLE", reason: "GUEST" });
    expect(await apptStamps(t, g.id)).toHaveLength(0);
    const w = await registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: t.profileId }, ctx);
    expect(w.stampStatus).toBe("GRANTED");
    expect(await apptStamps(t, w.id)).toHaveLength(1);
    // Aviso suave en la caja: ya recibió hoy el sello de una cita.
    expect(await hasAppointmentStampToday(t.employee, t.business.id, t.profileId)).toBe(true);
  });

  it("varios programas activos sin elegir: PROGRAM_AMBIGUOUS; sin tarjeta en el elegido: NO_CARD; con emisión automática, se emite y se sella", async () => {
    const t = await setup();
    const second = await createActiveProgram(t.owner, t.business.id, { name: "Cortes" });
    await setMode(t, "AUTO");
    const a = await bookFor(t);
    expect(await complete(t, a)).toMatchObject({ stampStatus: "DENIED", stampDenialReason: "PROGRAM_AMBIGUOUS" });

    await setMode(t, "AUTO", { programId: second.id });
    const b = await bookFor(t);
    expect(await complete(t, b)).toMatchObject({ stampStatus: "DENIED", stampDenialReason: "NO_CARD" });

    await setMode(t, "AUTO", { programId: second.id, autoIssueCard: "on" });
    const r = await stampAppointment(t.employee, t.business.id, b.id, ctx, b.startsAt);
    expect(r).toMatchObject({ status: "GRANTED", stampCount: 1 });
    const cards = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findMany({ where: { profileId: t.profileId, programId: second.id } }));
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ status: "ACTIVE", stampCount: 1 });
    expect(await stampCount(t)).toBe(0);
  });
});

describe("Modo OFFER (por defecto)", () => {
  it("completar no sella; 'Dar sello' da 1; dos toques concurrentes dan 1 (el segundo, replayed)", async () => {
    const t = await setup();
    const a = await bookFor(t);
    const done = await complete(t, a);
    expect(done).toMatchObject({ status: "COMPLETED", stampStatus: "NONE" });
    expect(await apptStamps(t, a.id)).toHaveLength(0);
    const agenda = await getAgendaDay(t.employee, t.business.id, { date: day(2) }, a.startsAt);
    expect(agenda.stampMode).toBe("OFFER");
    expect(agenda.appointments.find((x) => x.id === a.id)).toMatchObject({ canOfferStamp: true, stampStatus: "NONE" });

    // EMPLOYEE puede sellar.
    const [s1, s2] = await Promise.all([
      stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt),
      stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt),
    ]);
    expect([s1.replayed, s2.replayed].sort()).toEqual([false, true]);
    expect(s1.transactionId).toBe(s2.transactionId);
    expect(await apptStamps(t, a.id)).toHaveLength(1);
    expect(await stampCount(t)).toBe(1);
    const after = await getAgendaDay(t.employee, t.business.id, { date: day(2) }, a.startsAt);
    expect(after.appointments.find((x) => x.id === a.id)).toMatchObject({ canOfferStamp: false, stampStatus: "GRANTED" });
  });

  it("NO_SHOW, pendiente o asistencia anulada: sin sello", async () => {
    const t = await setup();
    const p = await bookFor(t);
    await expect(stampAppointment(t.employee, t.business.id, p.id, ctx, p.startsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await markNoShow(t.employee, t.business.id, p.id, {}, ctx, new Date(p.startsAt.getTime() + 16 * 60_000));
    await expect(stampAppointment(t.employee, t.business.id, p.id, ctx, p.startsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const v = await bookFor(t);
    await complete(t, v);
    await voidAttendance(t.owner, t.business.id, v.id, { reason: "Marcada por error" }, ctx, v.startsAt);
    await expect(stampAppointment(t.employee, t.business.id, v.id, ctx, v.startsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect([...(await apptStamps(t, p.id)), ...(await apptStamps(t, v.id))]).toHaveLength(0);
    expect(await stampCount(t)).toBe(0);
  });
});

describe("Modo OFF", () => {
  it("completar no sella y 'Dar sello' se rechaza", async () => {
    const t = await setup();
    await setMode(t, "OFF");
    const a = await bookFor(t);
    expect(await complete(t, a)).toMatchObject({ status: "COMPLETED", stampStatus: "NONE" });
    await expect(stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await apptStamps(t, a.id)).toHaveLength(0);
    const agenda = await getAgendaDay(t.employee, t.business.id, { date: day(2) }, a.startsAt);
    expect(agenda.appointments.find((x) => x.id === a.id)?.canOfferStamp).toBe(false);
  });
});

describe("Anular asistencia (revisión PO INC-04)", () => {
  it("el motivo es obligatorio; la pantalla sabe si la cita tiene sello appt_", async () => {
    const t = await setup();
    await setMode(t, "AUTO");
    const a = await bookFor(t);
    await complete(t, a);
    await expect(voidAttendance(t.owner, t.business.id, a.id, {}, ctx, a.startsAt)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(voidAttendance(t.owner, t.business.id, a.id, { reason: "  " }, ctx, a.startsAt)).rejects.toMatchObject({ code: "VALIDATION" });
    await voidAttendance(t.owner, t.business.id, a.id, { reason: "Era otro cliente" }, ctx, a.startsAt);
    const view = await getAppointment(t.owner, t.business.id, a.id);
    expect(view.appointmentStamp?.cardId).toBe(t.cardId);
    // No se revierte solo: el sello sigue en la tarjeta (se corrige con el ajuste manual).
    expect(await stampCount(t)).toBe(1);
  });
});

describe("Visitas por día (revisión PO INC-04)", () => {
  it("cita atendida + sello por QR el mismo día = 1 visita (día con cita)", async () => {
    const t = await setup();
    await registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: t.profileId }, ctx);
    await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: key() }, ctx);
    const v = await getCustomerVisits(t.owner, t.business.id, t.profileId);
    expect(v).toMatchObject({ total: 1, fromAppointments: 1, fromStamps: 0, timezone: TZ });
    // Los eventos siguen siendo 2 (la vista de días deduplica).
    const events = await withTenant(t.business.id, (tx) =>
      tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM customer_visits WHERE profile_id = ${t.profileId}::uuid`,
    );
    expect(Number(events[0]!.n)).toBe(2);
  });

  it("la cita cuenta en el día de su inicio (starts_at), en la zona del negocio", async () => {
    const t = await setup();
    const a = await bookFor(t);
    await complete(t, a);
    const [row] = await withTenant(t.business.id, (tx) =>
      tx.$queryRaw<{ visit_date: Date; has_appointment: boolean }[]>`
        SELECT visit_date, has_appointment FROM customer_visit_days WHERE profile_id = ${t.profileId}::uuid`,
    );
    expect(row?.has_appointment).toBe(true);
    expect(row?.visit_date.toISOString().slice(0, 10)).toBe(day(2));
  });
});

describe("CHECK del sello en la cita", () => {
  it("GRANTED exige la transacción; una cita no atendida no tiene resultado de sello", async () => {
    const t = await setup();
    const a = await bookFor(t);
    const update = (data: Record<string, unknown>) => withTenant(t.business.id, (tx) => tx.appointment.update({ where: { id: a.id }, data }));
    await expect(update({ stampStatus: "DENIED", stampDenialReason: "COOLDOWN", stampAttemptedAt: new Date() })).rejects.toThrow();
    await complete(t, a);
    await expect(update({ stampStatus: "GRANTED", stampAttemptedAt: new Date() })).rejects.toThrow();
    await expect(update({ stampStatus: "NONE", stampDenialReason: "COOLDOWN" })).rejects.toThrow();
  });
});

describe("B-1: el sello de una cita solo el día de la cita", () => {
  it("DAILY_LIMIT el día D; el reintento el día D+1 se rechaza y no sella", async () => {
    const t = await setup();
    await withTenant(t.business.id, (tx) => tx.loyaltyProgram.update({ where: { id: t.program.id }, data: { maxStampsPerDay: 1 } }));
    await setMode(t, "AUTO");
    await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: key() }, ctx);
    const a = await bookFor(t);
    expect(await complete(t, a)).toMatchObject({ stampStatus: "DENIED", stampDenialReason: "DAILY_LIMIT" });
    const nextDay = at(day(3), 9);
    await expect(stampAppointment(t.employee, t.business.id, a.id, ctx, nextDay)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("mismo día"),
    });
    expect(await apptStamps(t, a.id)).toHaveLength(0);
    expect(await stampCount(t)).toBe(1);
    const agenda = await getAgendaDay(t.employee, t.business.id, { date: day(2) }, nextDay);
    expect(agenda.appointments.find((x) => x.id === a.id)).toMatchObject({ canOfferStamp: false, stampWindowClosed: true });
    // El mismo día sí se puede reintentar (aquí sigue negado por el máximo diario, sin error).
    expect(await stampAppointment(t.employee, t.business.id, a.id, ctx, a.startsAt)).toMatchObject({ status: "DENIED", reason: "DAILY_LIMIT" });
  });

  it("OFFER: 'Dar sello' al día siguiente se rechaza", async () => {
    const t = await setup();
    const a = await bookFor(t);
    await complete(t, a);
    await expect(stampAppointment(t.employee, t.business.id, a.id, ctx, at(day(3), 0))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await apptStamps(t, a.id)).toHaveLength(0);
    expect((await getAppointment(t.owner, t.business.id, a.id, at(day(3), 0))).stampWindowClosed).toBe(true);
  });
});

describe("hasAppointmentStampToday (N-4)", () => {
  it("hoy sí; al día siguiente no; otro cliente no; con el módulo apagado no", async () => {
    const t = await setup();
    await setMode(t, "AUTO");
    const w = await registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: t.profileId }, ctx);
    expect(w.stampStatus).toBe("GRANTED");
    expect(await hasAppointmentStampToday(t.employee, t.business.id, t.profileId)).toBe(true);
    expect(await hasAppointmentStampToday(t.employee, t.business.id, t.profileId, new Date(Date.now() + 86_400_000))).toBe(false);
    const otherCard = await joinCustomer(t.business.slug, t.program.id, "Otro Cliente");
    const other = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: otherCard } }));
    expect(await hasAppointmentStampToday(t.employee, t.business.id, other.profileId)).toBe(false);
    await withPlatform((tx) => tx.businessSettings.update({ where: { businessId: t.business.id }, data: { appointmentsEnabled: false } }));
    expect(await hasAppointmentStampToday(t.employee, t.business.id, t.profileId)).toBe(false);
  });
});
