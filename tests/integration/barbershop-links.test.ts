/**
 * INC-14: "Mis citas" (barbero ↔ membresía, CIT-16) y vincular una visita sin registro a un cliente (CIT-17).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import {
  completeAppointment,
  createAppointment,
  getAgendaDay,
  getAgendaWeek,
  getAppointment,
  linkAppointmentCustomer,
  registerWalkIn,
  voidAttendance,
} from "@/server/modules/barbershop/agenda-service";
import { stampAppointment, updateAppointmentStampSettings } from "@/server/modules/barbershop/appointment-stamp-service";
import { appointmentStampKey } from "@/server/modules/barbershop/appointment-stamps";
import { getAppointmentReminder, openAppointmentReminder } from "@/server/modules/barbershop/reminder-service";
import { createCatalogService, createProfessional, getBarbershopCatalog, updateProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { getAppointmentStats, getAgendaTodaySummary } from "@/server/modules/barbershop/stats-service";
import { getCustomerVisits } from "@/server/modules/barbershop/visits";
import { segmentMembersTx } from "@/server/modules/messaging/segments";
import { revokeMember } from "@/server/modules/staff/service";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);
const DAY_MS = 24 * 60 * 60 * 1000;

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ, country: "CR" } }));
  const managerUser = await createTestUser();
  await addMember(t.business.id, managerUser.id, "MANAGER");
  const manager = await actorFor(managerUser.id);
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  const luis = await createProfessional(t.owner, t.business.id, { name: "Luis" }, ctx);
  for (const p of [carlos, luis]) await replaceWeeklySchedule(t.owner, t.business.id, p.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const membershipOf = (actor: { memberships: { businessId: string; membershipId: string }[] }) =>
    actor.memberships.find((m) => m.businessId === t.business.id)!.membershipId;
  return { ...t, manager, carlos, luis, corte, program, membershipOf };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function joinCustomer(t: Setup, name = "Marta Cliente") {
  const tag = key().slice(2, 14);
  const joined = await joinProgram(t.business.slug, t.program.id, { cedula: cedula(), name, email: `link-${tag}@test.local`, acceptTerms: true }, { ...ctx, ip: `link-${tag}` }, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
  return { profileId: card.profileId, cardId: card.id };
}

const link = (t: Setup, appointmentId: string, profileId: string, actor = t.employee, now?: Date) =>
  linkAppointmentCustomer(actor, t.business.id, appointmentId, { profileId }, ctx, now);
const walkIn = (t: Setup, now?: Date, extra: Record<string, unknown> = {}) =>
  registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, guestName: "Pedro Invitado", guestPhone: "8777-0000", ...extra }, ctx, now);
const apptStamps = (t: Setup, appointmentId: string) =>
  withTenant(t.business.id, (tx) => tx.stampTransaction.findMany({ where: { businessId: t.business.id, idempotencyKey: appointmentStampKey(appointmentId) } }));
const stampCount = async (t: Setup, cardId: string) => (await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }))).stampCount;
const professionalRow = (t: Setup, id: string) => withTenant(t.business.id, (tx) => tx.professional.findUniqueOrThrow({ where: { id } }));

describe("CIT-16: vínculo barbero ↔ membresía", () => {
  let t: Setup;
  let other: Setup;
  beforeAll(async () => {
    t = await setup();
    other = await setup();
  });

  it("OWNER/MANAGER vinculan a un miembro activo del mismo negocio; se audita sin datos personales", async () => {
    const membershipId = t.membershipOf(t.employee);
    await updateProfessional(t.manager, t.business.id, t.carlos.id, { name: "Carlos", sortOrder: "0", membershipId }, ctx);
    expect((await professionalRow(t, t.carlos.id)).membershipId).toBe(membershipId);
    const row = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { businessId: t.business.id, action: "professional.linked" } }));
    expect(row?.entityId).toBe(t.carlos.id);
    expect(row?.metadata).toEqual({ membershipId, previousMembershipId: null });
    const catalog = await getBarbershopCatalog(t.owner, t.business.id);
    expect(catalog.professionals.find((p) => p.id === t.carlos.id)?.linkedMemberName).toBeTruthy();
    expect(catalog.staff.map((m) => m.id)).toContain(membershipId);
    // Editar sin el campo no toca el vínculo.
    await updateProfessional(t.owner, t.business.id, t.carlos.id, { name: "Carlos R" }, ctx);
    expect((await professionalRow(t, t.carlos.id)).membershipId).toBe(membershipId);
  });

  it("EMPLOYEE no puede vincular; una membresía de otro negocio es NOT_FOUND", async () => {
    await expect(updateProfessional(t.employee, t.business.id, t.luis.id, { name: "Luis", membershipId: t.membershipOf(t.employee) }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateProfessional(t.owner, t.business.id, t.luis.id, { name: "Luis", membershipId: other.membershipOf(other.employee) }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await professionalRow(t, t.luis.id)).membershipId).toBeNull();
  });

  it("la BD rechaza un vínculo a otro negocio (FK compuesta) aunque se salte el servicio", async () => {
    await expect(
      withTenant(t.business.id, (tx) => tx.professional.update({ where: { id: t.luis.id }, data: { membershipId: other.membershipOf(other.employee) } })),
    ).rejects.toThrow();
  });

  it("como mucho un barbero por membresía (servicio y BD)", async () => {
    const membershipId = t.membershipOf(t.employee);
    await expect(updateProfessional(t.owner, t.business.id, t.luis.id, { name: "Luis", membershipId }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(withTenant(t.business.id, (tx) => tx.professional.update({ where: { id: t.luis.id }, data: { membershipId } }))).rejects.toThrow(/professionals_membership_unique|Unique constraint/);
  });

  it("'' quita el vínculo y se audita", async () => {
    await updateProfessional(t.owner, t.business.id, t.carlos.id, { name: "Carlos", membershipId: "" }, ctx);
    expect((await professionalRow(t, t.carlos.id)).membershipId).toBeNull();
    const row = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { businessId: t.business.id, action: "professional.unlinked" } }));
    expect(row?.metadata).toMatchObject({ membershipId: null, previousMembershipId: t.membershipOf(t.employee) });
  });

  it("revocar la membresía rompe el vínculo (SetNull) y el barbero sigue existiendo; no se vincula a una revocada", async () => {
    const membershipId = t.membershipOf(t.employee);
    await updateProfessional(t.owner, t.business.id, t.carlos.id, { name: "Carlos", membershipId }, ctx);
    await revokeMember(t.owner, t.business.id, membershipId, ctx);
    const carlos = await professionalRow(t, t.carlos.id);
    expect(carlos).toMatchObject({ membershipId: null, active: true });
    const row = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { businessId: t.business.id, action: "staff.revoked", entityId: membershipId } }));
    expect(row?.metadata).toMatchObject({ unlinkedProfessionalId: t.carlos.id });
    await expect(updateProfessional(t.owner, t.business.id, t.carlos.id, { name: "Carlos", membershipId }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await getBarbershopCatalog(t.owner, t.business.id)).staff.map((m) => m.id)).not.toContain(membershipId);
  });

  it("borrar la membresía (p. ej. al borrar el usuario) anula solo el vínculo", async () => {
    const u = await createTestUser();
    await addMember(t.business.id, u.id, "EMPLOYEE");
    const m = (await actorFor(u.id)).memberships[0]!.membershipId;
    await updateProfessional(t.owner, t.business.id, t.luis.id, { name: "Luis", membershipId: m }, ctx);
    await withPlatform((tx) => tx.user.delete({ where: { id: u.id } }));
    expect(await professionalRow(t, t.luis.id)).toMatchObject({ membershipId: null, businessId: t.business.id });
  });
});

describe("CIT-16: agenda 'Mis citas'", () => {
  let t: Setup;
  const date = day(2);
  beforeAll(async () => {
    t = await setup();
    await updateProfessional(t.owner, t.business.id, t.carlos.id, { name: "Carlos", membershipId: t.membershipOf(t.employee) }, ctx);
    await updateProfessional(t.owner, t.business.id, t.luis.id, { name: "Luis", membershipId: t.membershipOf(t.owner) }, ctx);
    for (const [p, h] of [[t.carlos, 9], [t.luis, 9], [t.luis, 10]] as const) {
      await createAppointment(t.owner, t.business.id, { professionalId: p.id, serviceId: t.corte.id, startsAt: at(date, h).toISOString(), guestName: "Invitado" }, ctx);
    }
  });

  it("EMPLOYEE vinculado abre en 'Mis citas' (día y semana): solo las citas de su barbero", async () => {
    const d = await getAgendaDay(t.employee, t.business.id, { date });
    expect(d).toMatchObject({ myProfessionalId: t.carlos.id, defaultMine: true, selectedIds: [t.carlos.id] });
    expect(d.appointments).toHaveLength(1);
    expect(d.appointments.every((a) => a.professionalId === t.carlos.id)).toBe(true);
    const w = await getAgendaWeek(t.employee, t.business.id, { date });
    expect(w.selectedIds).toEqual([t.carlos.id]);
    expect(w.days.flatMap((x) => x.appointments).map((a) => a.professionalId)).toEqual([t.carlos.id]);
  });

  it("'Todos' a un toque (explicitAll) y la URL manda: es un filtro, no un permiso", async () => {
    const all = await getAgendaDay(t.employee, t.business.id, { date, explicitAll: true });
    expect(all.selectedIds).toEqual([]);
    expect(all.appointments).toHaveLength(3);
    const luis = await getAgendaDay(t.employee, t.business.id, { date, professionalIds: [t.luis.id] });
    expect(luis.appointments).toHaveLength(2);
    const week = await getAgendaWeek(t.employee, t.business.id, { date, explicitAll: "on" });
    expect(week.days.flatMap((x) => x.appointments)).toHaveLength(3);
  });

  it("OWNER vinculado: ve a todos por defecto, con el atajo disponible", async () => {
    const d = await getAgendaDay(t.owner, t.business.id, { date });
    expect(d).toMatchObject({ myProfessionalId: t.luis.id, defaultMine: false, selectedIds: [] });
    expect(d.appointments).toHaveLength(3);
    const mine = await getAgendaDay(t.owner, t.business.id, { date, professionalIds: [t.luis.id] });
    expect(mine.appointments.map((a) => a.professionalId)).toEqual([t.luis.id, t.luis.id]);
  });

  it("sin vínculo no hay atajo; un barbero inactivo no abre por defecto", async () => {
    const d = await getAgendaDay(t.manager, t.business.id, { date });
    expect(d).toMatchObject({ myProfessionalId: null, defaultMine: false });
    await withTenant(t.business.id, (tx) => tx.professional.update({ where: { id: t.carlos.id }, data: { active: false } }));
    const e = await getAgendaDay(t.employee, t.business.id, { date });
    expect(e).toMatchObject({ myProfessionalId: null, defaultMine: false, selectedIds: [] });
    await withTenant(t.business.id, (tx) => tx.professional.update({ where: { id: t.carlos.id }, data: { active: true } }));
  });

  it("'Mis citas de hoy' en el inicio del panel", async () => {
    await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(date, 11).toISOString(), guestName: "Otro" }, ctx);
    const s = await getAgendaTodaySummary(t.employee, t.business.id, at(date, 7));
    expect(s?.myToday).toEqual({ professionalId: t.carlos.id, count: 2 });
    expect((await getAgendaTodaySummary(t.manager, t.business.id, at(date, 7)))?.myToday).toBeNull();
  });
});

describe("CIT-17: vincular una visita sin registro a un cliente", () => {
  let t: Setup;
  let other: Setup;
  beforeAll(async () => {
    t = await setup();
    other = await setup();
  });

  it("vincula una llegada sin cita de hoy: borra los datos del invitado, no sella, deja historial y auditoría sin datos personales", async () => {
    const c = await joinCustomer(t);
    const w = await walkIn(t);
    expect(w).toMatchObject({ stampStatus: "NOT_APPLICABLE", stampDenialReason: "GUEST" });
    const linked = await link(t, w.id, c.profileId);
    expect(linked).toMatchObject({ profileId: c.profileId, guestName: null, guestPhone: null, stampStatus: "NONE", stampDenialReason: null });
    expect(await apptStamps(t, w.id)).toHaveLength(0);
    expect(await stampCount(t, c.cardId)).toBe(0);

    const events = await withTenant(t.business.id, (tx) => tx.appointmentEvent.findMany({ where: { appointmentId: w.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));
    expect(events.at(-1)).toMatchObject({ type: "UPDATED", data: { customerChanged: true, notesChanged: false, linked: true } });
    const row = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { businessId: t.business.id, action: "appointment.customer_linked", entityId: w.id } }));
    expect(row?.metadata).toEqual({ profileId: c.profileId, isWalkIn: true, guestPhoneCleared: true });
    expect(JSON.stringify(row)).not.toMatch(/Pedro|8777|Marta|@test\.local/);

    // Detalle: ya no se ofrece vincular; "Dar sello" sí (es hoy y el modo por defecto es OFFER).
    const detail = await getAppointment(t.employee, t.business.id, w.id);
    expect(detail).toMatchObject({ linkCustomerProblem: "HAS_CUSTOMER", canOfferStamp: true, stampWindowClosed: false });

    // Doble toque con el mismo cliente: sin cambios ni otro evento; con otro cliente: no.
    await link(t, w.id, c.profileId);
    expect(await withTenant(t.business.id, (tx) => tx.appointmentEvent.count({ where: { appointmentId: w.id } }))).toBe(events.length);
    const c2 = await joinCustomer(t, "Otra Persona");
    await expect(link(t, w.id, c2.profileId)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    // "Dar sello" después de vincular hoy: un sello, idempotente.
    const s1 = await stampAppointment(t.employee, t.business.id, w.id, ctx);
    const s2 = await stampAppointment(t.employee, t.business.id, w.id, ctx);
    expect(s1.status).toBe("GRANTED");
    expect(s2).toMatchObject({ status: "GRANTED", replayed: true, transactionId: s1.transactionId });
    expect(await apptStamps(t, w.id)).toHaveLength(1);
    expect(await stampCount(t, c.cardId)).toBe(1);
  });

  it("la visita pasa a contar en las visitas del cliente, en los segmentos y en los indicadores", async () => {
    const c = await joinCustomer(t, "Visitas Cliente");
    const w = await walkIn(t);
    const now = new Date();
    const segment = () =>
      withTenant(t.business.id, (tx) => segmentMembersTx(tx, t.business.id, { segment: "MIN_VISITS", minDays: 1, days: 30 }, now)).then((m) => m.map((x) => x.profileId));
    const stats = () => getAppointmentStats(t.owner, t.business.id, {});
    expect((await getCustomerVisits(t.owner, t.business.id, c.profileId))?.total).toBe(0);
    expect(await segment()).not.toContain(c.profileId);
    const before = await stats();

    await link(t, w.id, c.profileId);
    expect(await getCustomerVisits(t.owner, t.business.id, c.profileId)).toMatchObject({ total: 1, fromAppointments: 1, fromStamps: 0 });
    expect(await segment()).toContain(c.profileId);
    const after = await stats();
    expect(after.visits.customerDays).toBe(before.visits.customerDays + 1);
    expect(after.visits.anonymous).toBe(before.visits.anonymous - 1);
    expect(after.visits.total).toBe(before.visits.total);
  });

  it("modo AUTO: vincular tampoco sella", async () => {
    const t3 = await setup();
    await updateAppointmentStampSettings(t3.owner, t3.business.id, { mode: "AUTO" }, ctx);
    const c = await joinCustomer(t3);
    const w = await walkIn(t3);
    await link(t3, w.id, c.profileId);
    expect(await apptStamps(t3, w.id)).toHaveLength(0);
    expect(await stampCount(t3, c.cardId)).toBe(0);
  });

  it("una visita de otro día se vincula sin sello, y 'Dar sello' no se ofrece ni se acepta", async () => {
    const c = await joinCustomer(t, "Ayer Cliente");
    const yesterday = new Date(Date.now() - DAY_MS);
    const w = await walkIn(t, yesterday);
    await link(t, w.id, c.profileId);
    const detail = await getAppointment(t.employee, t.business.id, w.id);
    expect(detail).toMatchObject({ isStampDay: false, canOfferStamp: false, stampWindowClosed: true });
    await expect(stampAppointment(t.employee, t.business.id, w.id, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await apptStamps(t, w.id)).toHaveLength(0);
  });

  it("ventana de 30 días, solo visitas atendidas y sin anular", async () => {
    const c = await joinCustomer(t, "Ventana Cliente");
    const old = await walkIn(t, new Date(Date.now() - 31 * DAY_MS));
    await expect(link(t, old.id, c.profileId)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await getAppointment(t.employee, t.business.id, old.id)).linkCustomerProblem).toBe("TOO_OLD");
    const inside = await walkIn(t, new Date(Date.now() - 29 * DAY_MS));
    await expect(link(t, inside.id, c.profileId)).resolves.toMatchObject({ profileId: c.profileId });

    const booked = await createAppointment(t.owner, t.business.id, { professionalId: t.luis.id, serviceId: t.corte.id, startsAt: at(day(3), 9).toISOString(), guestName: "Reserva" }, ctx);
    await expect(link(t, booked.id, c.profileId)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const voided = await walkIn(t);
    await voidAttendance(t.owner, t.business.id, voided.id, { reason: "Por error" }, ctx);
    await expect(link(t, voided.id, c.profileId)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("permisos y aislamiento: perfil anonimizado u otro negocio → NOT_FOUND; cita de otro negocio → NOT_FOUND; super admin no", async () => {
    const w = await walkIn(t);
    const anon = await joinCustomer(t, "Anon Cliente");
    await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.update({ where: { id: anon.profileId }, data: { anonymizedAt: new Date() } }));
    await expect(link(t, w.id, anon.profileId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreign = await joinCustomer(other);
    await expect(link(t, w.id, foreign.profileId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const mine = await joinCustomer(t, "Propio Cliente");
    await expect(linkAppointmentCustomer(other.owner, other.business.id, w.id, { profileId: mine.profileId }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    await expect(link(t, w.id, mine.profileId, admin)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(linkAppointmentCustomer(t.employee, t.business.id, w.id, {}, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await withTenant(t.business.id, (tx) => tx.appointment.findUniqueOrThrow({ where: { id: w.id } }))).profileId).toBeNull();
    // El MANAGER también puede vincular.
    await expect(link(t, w.id, mine.profileId, t.manager)).resolves.toMatchObject({ profileId: mine.profileId });
  });

  it("INC-13: un recordatorio abierto antes queda desactualizado (CUSTOMER_CHANGED) al vincular", async () => {
    const c = await joinCustomer(t, "Recordatorio Cliente");
    const startsAt = at(day(2), 15);
    const a = await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: startsAt.toISOString(), guestName: "Ana", guestPhone: "8777-1111" }, ctx);
    await openAppointmentReminder(t.employee, t.business.id, a.id, ctx);
    await completeAppointment(t.employee, t.business.id, a.id, {}, ctx, startsAt);
    expect((await getAppointmentReminder(t.employee, t.business.id, a.id)).lastOpenedStale).toBeNull();
    await link(t, a.id, c.profileId, t.employee, startsAt);
    expect((await getAppointmentReminder(t.employee, t.business.id, a.id)).lastOpenedStale).toBe("CUSTOMER_CHANGED");
  });
});
