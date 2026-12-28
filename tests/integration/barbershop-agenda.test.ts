import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase, disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { isExclusionViolation } from "@/server/lib/db-errors";
import type { StaffActor } from "@/server/auth/rbac";
import { joinProgram } from "@/server/modules/cards/service";
import {
  cancelAppointment,
  confirmAppointment,
  createAppointment,
  findSlots,
  getAgendaDay,
  getAgendaRevision,
  getAgendaWeek,
  rescheduleAppointment,
  searchAgendaCustomers,
  updateAppointment,
} from "@/server/modules/barbershop/agenda-service";
import {
  createCatalogService,
  createProfessional,
  getBarbershopCatalog,
  setCatalogServiceActive,
  setProfessionalActive,
  updateCatalogService,
  updateProfessional,
} from "@/server/modules/barbershop/service";
import { addTimeOff, getAvailability, replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, utcToZoned, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { weekStartOf } from "@/server/modules/barbershop/agenda-week";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const hm = (h: number, m = 0) => h * 60 + m;
/** Fecha local a N días de hoy (siempre dentro de la ventana de 60 días). */
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, hm(h, m), TZ);

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } }));
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  const ana = await createProfessional(t.owner, t.business.id, { name: "Ana" }, ctx);
  for (const p of [carlos, ana]) await replaceWeeklySchedule(t.owner, t.business.id, p.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  const barba = await createCatalogService(t.owner, t.business.id, { name: "Barba", durationMinutes: "20", price: "4000" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const email = `cita-${key().slice(2, 12)}@test.local`;
  // IP propia por alta: el límite de altas por IP (15/10 min) es compartido con los demás archivos de prueba.
  const joinCtx = { ...ctx, ip: `agenda-${key().slice(2, 12)}` };
  const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Luis Cliente", email, phone: "8888-1234", acceptTerms: true }, joinCtx, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
  return { ...t, carlos, ana, corte, barba, profileId: card.profileId, email };
}

type Setup = Awaited<ReturnType<typeof setup>>;
const book = (t: Setup, actor: StaffActor, extra: Record<string, unknown>) =>
  createAppointment(actor, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, ...extra }, ctx);

describe("Crear citas", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("con cliente registrado: copia nombre, duración y precio del servicio, queda PENDIENTE y se audita", async () => {
    const a = await book(t, t.owner, { startsAt: at(day(2), 10).toISOString(), profileId: t.profileId, notes: "Prefiere tijera" });
    expect(a).toMatchObject({ status: "PENDING", serviceName: "Corte", durationMinutes: 30, priceCents: 750_000, profileId: t.profileId, guestName: null, notes: "Prefiere tijera" });
    expect(a.endsAt.getTime() - a.startsAt.getTime()).toBe(30 * 60_000);
    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.count({ where: { entityId: a.id, action: "appointment.created" } }));
    expect(audits).toBe(1);
  });

  it("con cliente sin registro (nombre y teléfono, sin perfil)", async () => {
    const a = await book(t, t.employee, { startsAt: at(day(2), 11).toISOString(), guestName: "  Pedro  ", guestPhone: "8777-0000" });
    expect(a).toMatchObject({ profileId: null, guestName: "Pedro", guestPhone: "8777-0000" });
  });

  it("registrar un cliente nuevo con una cédula ya registrada reutiliza su perfil (no lo rechaza) y actualiza sus datos", async () => {
    const ced = cedula();
    const mail1 = `panel-${key().slice(2, 12)}@test.local`;
    const a1 = await createAppointment(
      t.owner,
      t.business.id,
      { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(9), 9).toISOString(), newCustomer: true, guestName: "Cliente Uno", guestCedula: ced, guestEmail: mail1, guestPhone: "8888-1212", termsAccepted: true },
      ctx,
    );
    // Otro correo, misma cédula: es el mismo cliente. Se reutiliza su perfil y se mueve el correo (estaba libre).
    const mail2 = `panel-${key().slice(2, 12)}@test.local`;
    const a2 = await createAppointment(
      t.owner,
      t.business.id,
      { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(9), 11).toISOString(), newCustomer: true, guestName: "Cliente Dos", guestCedula: ced, guestEmail: mail2, guestPhone: "8888-3434", termsAccepted: true },
      ctx,
    );
    expect(a1.profileId).toBeTruthy();
    expect(a2.profileId).toBe(a1.profileId);
    const p = await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: a1.profileId! }, include: { customer: true } }));
    expect(p).toMatchObject({ displayName: "Cliente Dos", cedula: ced });
    expect(p.customer.email).toBe(mail2);
  });

  it("valida el cliente: ninguno, ambos o teléfono inválido", async () => {
    const startsAt = at(day(2), 12).toISOString();
    await expect(book(t, t.owner, { startsAt })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(book(t, t.owner, { startsAt, profileId: t.profileId, guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(book(t, t.owner, { startsAt, guestName: "X", guestPhone: "abc" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(book(t, t.owner, { startsAt, guestName: "X", notes: "n".repeat(501) })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("5 reservas simultáneas del mismo horario: exactamente 1 gana y 4 reciben CONFLICT", async () => {
    const startsAt = at(day(3), 9).toISOString();
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => book(t, t.employee, { startsAt, guestName: `Cliente ${i}` })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(4);
    for (const r of rejected) expect(r.reason).toMatchObject({ code: "CONFLICT" });
  });

  it("un horario ocupado responde CONFLICT; uno que se cruza en parte también", async () => {
    await book(t, t.owner, { startsAt: at(day(4), 10).toISOString(), guestName: "A" });
    await expect(book(t, t.owner, { startsAt: at(day(4), 10).toISOString(), guestName: "B" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(book(t, t.owner, { startsAt: at(day(4), 10, 15).toISOString(), guestName: "B" })).rejects.toMatchObject({ code: "CONFLICT" });
    // Contigua (10:30) sí; con otro barbero a la misma hora también.
    await expect(book(t, t.owner, { startsAt: at(day(4), 10, 30).toISOString(), guestName: "C" })).resolves.toBeDefined();
    await expect(createAppointment(t.owner, t.business.id, { professionalId: t.ana.id, serviceId: t.corte.id, startsAt: at(day(4), 10).toISOString(), guestName: "D" }, ctx)).resolves.toBeDefined();
  });

  it("fuera de horario, en un día libre o fuera de la rejilla: VALIDATION", async () => {
    await expect(book(t, t.owner, { startsAt: at(day(5), 7).toISOString(), guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(book(t, t.owner, { startsAt: at(day(5), 19, 45).toISOString(), guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(book(t, t.owner, { startsAt: at(day(5), 10, 5).toISOString(), guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
    await addTimeOff(t.owner, t.business.id, t.carlos.id, { startDate: day(6), endDate: day(6) }, ctx);
    await expect(book(t, t.owner, { startsAt: at(day(6), 10).toISOString(), guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("en el pasado o a más de 60 días: VALIDATION", async () => {
    await expect(book(t, t.owner, { startsAt: at(day(-1), 10).toISOString(), guestName: "X" })).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { startsAt: ["No se pueden agendar citas en el pasado."] },
    });
    await expect(book(t, t.owner, { startsAt: at(day(61), 10).toISOString(), guestName: "X" })).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { startsAt: ["Solo se puede agendar hasta 60 días adelante."] },
    });
  });

  it("barbero o servicio inactivo: VALIDATION; de otro negocio: NOT_FOUND", async () => {
    const other = await setup();
    const startsAt = at(day(7), 10).toISOString();
    await setProfessionalActive(t.owner, t.business.id, t.ana.id, { active: false }, ctx);
    await expect(createAppointment(t.owner, t.business.id, { professionalId: t.ana.id, serviceId: t.corte.id, startsAt, guestName: "X" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await setProfessionalActive(t.owner, t.business.id, t.ana.id, { active: true }, ctx);
    await setCatalogServiceActive(t.owner, t.business.id, t.barba.id, { active: false }, ctx);
    await expect(book(t, t.owner, { serviceId: t.barba.id, startsAt, guestName: "X" })).rejects.toMatchObject({ code: "VALIDATION" });
    await setCatalogServiceActive(t.owner, t.business.id, t.barba.id, { active: true }, ctx);

    await expect(book(t, t.owner, { professionalId: other.carlos.id, startsAt, guestName: "X" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(book(t, t.owner, { serviceId: other.corte.id, startsAt, guestName: "X" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(book(t, t.owner, { startsAt, profileId: other.profileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createAppointment(other.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt, guestName: "X" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("editar el servicio no cambia la copia guardada en la cita", async () => {
    const a = await book(t, t.owner, { startsAt: at(day(8), 10).toISOString(), guestName: "Snap" });
    await updateCatalogService(t.owner, t.business.id, t.corte.id, { name: "Corte premium", durationMinutes: "45", price: "9000" }, ctx);
    const agenda = await getAgendaDay(t.owner, t.business.id, { date: day(8) });
    expect(agenda.appointments.find((x) => x.id === a.id)).toMatchObject({ serviceName: "Corte", durationMinutes: 30, priceCents: 750_000 });
    await updateCatalogService(t.owner, t.business.id, t.corte.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  });
});

describe("Cambios de estado, reprogramación y edición", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("confirmar, cancelar con motivo; la cancelada libera el horario y ya no cambia de estado", async () => {
    const startsAt = at(day(2), 15).toISOString();
    const a = await book(t, t.employee, { startsAt, guestName: "Rosa" });
    expect((await confirmAppointment(t.employee, t.business.id, a.id, {}, ctx)).status).toBe("CONFIRMED");
    expect((await confirmAppointment(t.employee, t.business.id, a.id, {}, ctx)).status).toBe("CONFIRMED"); // doble clic
    const c = await cancelAppointment(t.employee, t.business.id, a.id, { reason: "Se enfermó" }, ctx);
    expect(c).toMatchObject({ status: "CANCELLED", cancelReason: "Se enfermó" });
    expect(c.cancelledAt).toBeInstanceOf(Date);
    await expect(confirmAppointment(t.owner, t.business.id, a.id, {}, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    // El horario quedó libre.
    await expect(book(t, t.owner, { startsAt, guestName: "Otra" })).resolves.toMatchObject({ status: "PENDING" });
    const actions = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: a.id }, orderBy: { createdAt: "asc" }, select: { action: true } }));
    expect(actions.map((x) => x.action)).toEqual(["appointment.created", "appointment.confirmed", "appointment.cancelled"]);
  });

  it("reprogramar revalida, cambia la copia del servicio y vuelve a PENDIENTE; a un horario ocupado: CONFLICT", async () => {
    const a = await book(t, t.owner, { startsAt: at(day(3), 10).toISOString(), guestName: "Mario" });
    await confirmAppointment(t.owner, t.business.id, a.id, {}, ctx);
    const taken = await createAppointment(t.owner, t.business.id, { professionalId: t.ana.id, serviceId: t.corte.id, startsAt: at(day(3), 12).toISOString(), guestName: "Ocupa" }, ctx);
    await expect(rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.ana.id, serviceId: t.corte.id, startsAt: taken.startsAt.toISOString() }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.ana.id, serviceId: t.corte.id, startsAt: at(day(3), 7).toISOString() }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });

    // Moverla 15 min dentro de su propio horario: no choca consigo misma.
    const moved = await rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.barba.id, startsAt: at(day(3), 10, 15).toISOString() }, ctx);
    expect(moved).toMatchObject({ status: "PENDING", serviceName: "Barba", durationMinutes: 20, priceCents: 400_000 });
    expect(moved.startsAt.toISOString()).toBe(at(day(3), 10, 15).toISOString());
  });

  it("editar notas y cliente; un perfil de otro negocio: NOT_FOUND", async () => {
    const other = await setup();
    const a = await book(t, t.owner, { startsAt: at(day(4), 16).toISOString(), guestName: "Invitado" });
    const withProfile = await updateAppointment(t.owner, t.business.id, a.id, { profileId: t.profileId, notes: "Llega 5 min tarde" }, ctx);
    expect(withProfile).toMatchObject({ profileId: t.profileId, guestName: null, guestPhone: null, notes: "Llega 5 min tarde" });
    const notesOnly = await updateAppointment(t.owner, t.business.id, a.id, { notes: "" }, ctx);
    expect(notesOnly).toMatchObject({ profileId: t.profileId, notes: null });
    await expect(updateAppointment(t.owner, t.business.id, a.id, { profileId: other.profileId }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(cancelAppointment(other.owner, other.business.id, a.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("el empleado agenda, confirma y cancela, pero no edita el catálogo", async () => {
    const a = await book(t, t.employee, { startsAt: at(day(5), 9).toISOString(), guestName: "E" });
    await confirmAppointment(t.employee, t.business.id, a.id, {}, ctx);
    await cancelAppointment(t.employee, t.business.id, a.id, {}, ctx);
    await expect(createCatalogService(t.employee, t.business.id, { name: "X", durationMinutes: "30", price: "1" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setProfessionalActive(t.employee, t.business.id, t.carlos.id, { active: false }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("Lectura: agenda, disponibilidad, búsqueda", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("la agenda del día respeta los límites del día en la zona del negocio", async () => {
    // Barbero con turno de 24 h para poder reservar a las 23:30 y a las 00:00 locales.
    const nocturno = await createProfessional(t.owner, t.business.id, { name: "Nocturno" }, ctx);
    await replaceWeeklySchedule(t.owner, t.business.id, nocturno.id, { shifts: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:55" })) }, ctx);
    const d = day(3);
    const late = await createAppointment(t.owner, t.business.id, { professionalId: nocturno.id, serviceId: t.barba.id, startsAt: at(d, 23, 30).toISOString(), guestName: "Tarde" }, ctx);
    const early = await createAppointment(t.owner, t.business.id, { professionalId: nocturno.id, serviceId: t.barba.id, startsAt: at(addDaysToDate(d, 1), 0).toISOString(), guestName: "Temprano" }, ctx);
    expect(utcToZoned(late.startsAt, "UTC").date).toBe(addDaysToDate(d, 1)); // en UTC ya es el día siguiente

    const agenda = await getAgendaDay(t.employee, t.business.id, { date: d });
    expect(agenda.timezone).toBe(TZ);
    expect(agenda.appointments.map((a) => a.id)).toContain(late.id);
    expect(agenda.appointments.map((a) => a.id)).not.toContain(early.id);
    const next = await getAgendaDay(t.employee, t.business.id, { date: addDaysToDate(d, 1) });
    expect(next.appointments.map((a) => a.id)).toContain(early.id);
    expect(next.appointments.map((a) => a.id)).not.toContain(late.id);

    const p = agenda.professionals.find((x) => x.id === nocturno.id)!;
    expect(p.shifts).toEqual([{ startMinute: 0, endMinute: hm(23, 55) }]);
    const filtered = await getAgendaDay(t.owner, t.business.id, { date: d, professionalId: t.carlos.id });
    expect(filtered.professionals.map((x) => x.id)).toEqual([t.carlos.id]);
    expect(filtered.appointments).toEqual([]);
  });

  it("la agenda muestra el cliente registrado o el invitado", async () => {
    const d = day(10);
    await book(t, t.owner, { startsAt: at(d, 9).toISOString(), profileId: t.profileId });
    await book(t, t.owner, { startsAt: at(d, 10).toISOString(), guestName: "Invitado", guestPhone: "8000-0000" });
    const agenda = await getAgendaDay(t.owner, t.business.id, { date: d });
    expect(agenda.appointments.map((a) => [a.customerName, a.customerPhone, a.isGuest])).toEqual([
      ["Luis Cliente", "8888-1234", false],
      ["Invitado", "8000-0000", true],
    ]);
  });

  it("la disponibilidad descuenta las citas activas y vuelve a ofrecer las canceladas", async () => {
    const d = day(5);
    const q = { professionalId: t.carlos.id, serviceId: t.corte.id, date: d };
    const before = await getAvailability(t.owner, t.business.id, q);
    const a = await book(t, t.owner, { startsAt: at(d, 10).toISOString(), guestName: "Ocupa" });
    const during = await getAvailability(t.owner, t.business.id, q);
    const iso = (xs: Date[]) => xs.map((x) => x.toISOString());
    expect(iso(during.slots)).not.toContain(at(d, 10).toISOString());
    expect(iso(during.slots)).not.toContain(at(d, 9, 45).toISOString()); // 09:45–10:15 se cruza
    expect(iso(during.slots)).toContain(at(d, 10, 30).toISOString());
    expect(during.slots).toHaveLength(before.slots.length - 3);
    await cancelAppointment(t.owner, t.business.id, a.id, {}, ctx);
    expect((await getAvailability(t.owner, t.business.id, q)).slots).toHaveLength(before.slots.length);
  });

  it("findSlots: un barbero o cualquiera, solo dentro de la ventana de reserva", async () => {
    const any = await findSlots(t.employee, t.business.id, { serviceId: t.corte.id, date: day(6) });
    expect(any.options.map((o) => o.professionalName).sort()).toEqual(["Ana", "Carlos", "Nocturno"]);
    expect(any.options.every((o) => o.slots.length > 0)).toBe(true);
    const one = await findSlots(t.employee, t.business.id, { serviceId: t.corte.id, date: day(6), professionalId: t.ana.id });
    expect(one.options.map((o) => o.professionalId)).toEqual([t.ana.id]);
    const far = await findSlots(t.employee, t.business.id, { serviceId: t.corte.id, date: day(70) });
    expect(far.options.every((o) => o.slots.length === 0)).toBe(true);
  });

  it("busca clientes del negocio por nombre, correo o teléfono; no los de otro negocio", async () => {
    const other = await setup();
    expect((await searchAgendaCustomers(t.employee, t.business.id, { q: "luis" })).map((c) => c.id)).toEqual([t.profileId]);
    expect((await searchAgendaCustomers(t.employee, t.business.id, { q: t.email.slice(0, 12) })).map((c) => c.id)).toEqual([t.profileId]);
    expect((await searchAgendaCustomers(t.employee, t.business.id, { q: "1234" })).map((c) => c.id)).toEqual([t.profileId]);
    expect((await searchAgendaCustomers(t.employee, t.business.id, { q: other.email.slice(0, 12) }))).toEqual([]);
    await expect(searchAgendaCustomers(t.employee, t.business.id, { q: "a" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("Avisos de citas afectadas y nombres únicos", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("desactivar, días libres y cambio de horario devuelven cuántas citas futuras quedan afectadas (sin cancelarlas)", async () => {
    const d1 = day(2);
    const d2 = day(3);
    await book(t, t.owner, { startsAt: at(d1, 9).toISOString(), guestName: "A" });
    await book(t, t.owner, { startsAt: at(d2, 15).toISOString(), guestName: "B" });
    await createAppointment(t.owner, t.business.id, { professionalId: t.ana.id, serviceId: t.barba.id, startsAt: at(d1, 9).toISOString(), guestName: "C" }, ctx);

    const catalog = await getBarbershopCatalog(t.owner, t.business.id);
    expect(catalog.professionals.find((p) => p.id === t.carlos.id)?.futureAppointments).toBe(2);
    expect(catalog.services.find((s) => s.id === t.barba.id)?.futureAppointments).toBe(1);

    expect(await addTimeOff(t.owner, t.business.id, t.carlos.id, { startDate: d2, endDate: d2, startTime: "14:00", endTime: "18:00" }, ctx)).toMatchObject({ affectedAppointments: 1 });
    // Horario nuevo solo de mañana: la cita de las 15:00 queda fuera.
    const morning = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "12:00" }));
    expect(await replaceWeeklySchedule(t.owner, t.business.id, t.carlos.id, { shifts: morning }, ctx)).toEqual({ affectedAppointments: 1, firstAffectedDate: d2 });
    expect(await setCatalogServiceActive(t.owner, t.business.id, t.barba.id, { active: false }, ctx)).toEqual({ affectedAppointments: 1, firstAffectedDate: d1 });
    expect(await setProfessionalActive(t.owner, t.business.id, t.carlos.id, { active: false }, ctx)).toEqual({ affectedAppointments: 2, firstAffectedDate: d1 });

    // Las citas siguen activas.
    const agenda = await getAgendaDay(t.owner, t.business.id, { date: d1 });
    expect(agenda.appointments.every((a) => a.status === "PENDING")).toBe(true);
    // El barbero inactivo con citas sigue apareciendo en la agenda de ese día.
    expect(agenda.professionals.map((p) => p.id)).toContain(t.carlos.id);
  });

  it("los barberos activos tienen nombres únicos (sin distinguir mayúsculas); reactivar con choque: CONFLICT", async () => {
    const x = await setup();
    await expect(createProfessional(x.owner, x.business.id, { name: " carlos " }, ctx)).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { name: expect.any(Array) } });
    await expect(updateProfessional(x.owner, x.business.id, x.ana.id, { name: "CARLOS" }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    await setProfessionalActive(x.owner, x.business.id, x.carlos.id, { active: false }, ctx);
    const second = await createProfessional(x.owner, x.business.id, { name: "Carlos" }, ctx);
    expect(second.active).toBe(true);
    await expect(setProfessionalActive(x.owner, x.business.id, x.carlos.id, { active: true }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    // Desactivar algo ya inactivo no repite la auditoría.
    await setProfessionalActive(x.owner, x.business.id, x.carlos.id, { active: false }, ctx);
    const deactivations = await withTenant(x.business.id, (tx) => tx.auditLog.count({ where: { entityId: x.carlos.id, action: "professional.deactivated" } }));
    expect(deactivations).toBe(1);
  });
});

describe("Base de datos: CHECKs, EXCLUDE y RLS de appointments", () => {
  it("los CHECK rechazan identidad doble o vacía, fechas invertidas y duración incoherente", async () => {
    const t = await setup();
    const startsAt = at(day(9), 10);
    const base = {
      businessId: t.business.id,
      professionalId: t.carlos.id,
      serviceId: t.corte.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      serviceName: "Corte",
      durationMinutes: 30,
      priceCents: 100,
    };
    for (const data of [
      { ...base },
      { ...base, guestName: "   " },
      { ...base, guestName: "X", profileId: t.profileId },
      { ...base, guestName: "X", endsAt: startsAt },
      { ...base, guestName: "X", durationMinutes: 45 },
      { ...base, guestName: "X", priceCents: -1 },
      { ...base, guestName: "X", guestPhone: "llámame" },
      { ...base, guestName: "X", status: "CANCELLED" as const },
      { ...base, guestName: "X", notes: "n".repeat(501) },
    ]) {
      await expect(withTenant(t.business.id, (tx) => tx.appointment.create({ data })), JSON.stringify(data)).rejects.toThrow();
    }
  });

  it("la EXCLUDE impide la doble reserva aunque se salte el servicio, y el error se reconoce", async () => {
    const t = await setup();
    const startsAt = at(day(9), 11);
    const row = {
      businessId: t.business.id,
      professionalId: t.carlos.id,
      serviceId: t.corte.id,
      guestName: "X",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      serviceName: "Corte",
      durationMinutes: 30,
      priceCents: 100,
    };
    await withTenant(t.business.id, (tx) => tx.appointment.create({ data: row }));
    const err = await withTenant(t.business.id, (tx) => tx.appointment.create({ data: { ...row, guestName: "Y" } })).catch((e: unknown) => e);
    expect(isExclusionViolation(err, "appointments_no_overlap")).toBe(true);
    // Cancelada no bloquea.
    await expect(withTenant(t.business.id, (tx) => tx.appointment.create({ data: { ...row, guestName: "Z", status: "CANCELLED", cancelledAt: new Date() } }))).resolves.toBeDefined();
  });

  it("RLS: sin contexto no se ve nada; con contexto solo lo propio; no se escribe en otro negocio", async () => {
    const a = await setup();
    const b = await setup();
    await book(a, a.owner, { startsAt: at(day(9), 12).toISOString(), guestName: "A" });
    const bAppt = await book(b, b.owner, { startsAt: at(day(9), 12).toISOString(), guestName: "B" });
    expect(await prismaBase().appointment.count()).toBe(0);
    const seen = await withTenant(a.business.id, (tx) => tx.appointment.findMany({ select: { businessId: true } }));
    expect(seen.every((x) => x.businessId === a.business.id)).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    const moved = await withTenant(a.business.id, (tx) => tx.appointment.updateMany({ where: { id: bAppt.id }, data: { notes: "hack" } }));
    expect(moved.count).toBe(0);
    await expect(
      withTenant(a.business.id, (tx) =>
        tx.appointment.create({
          data: { businessId: b.business.id, professionalId: b.carlos.id, serviceId: b.corte.id, guestName: "X", startsAt: at(day(9), 14), endsAt: at(day(9), 14, 30), serviceName: "Corte", durationMinutes: 30, priceCents: 0 },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("Vista semanal y filtro de varios barberos (INC-12)", () => {
  let t: Setup;
  let nocturno: { id: string };
  let monday: string;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    t = await setup();
    // Turno de casi 24 h para reservar a las 23:30 y a las 00:00 locales.
    nocturno = await createProfessional(t.owner, t.business.id, { name: "Nocturno" }, ctx);
    await replaceWeeklySchedule(t.owner, t.business.id, nocturno.id, { shifts: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:55" })) }, ctx);
    monday = weekStartOf(day(14)); // semana completa en el futuro y dentro de la ventana de 60 días
    const sunday = addDaysToDate(monday, 6);
    const bookAs = async (key: string, professionalId: string, date: string, h: number, m = 0) => {
      const a = await createAppointment(t.owner, t.business.id, { professionalId, serviceId: t.barba.id, startsAt: at(date, h, m).toISOString(), guestName: `${key} Apellido` }, ctx);
      ids[key] = a.id;
      return a;
    };
    await bookAs("antes", nocturno.id, addDaysToDate(monday, -1), 23, 30); // domingo anterior: fuera
    await bookAs("lunes", t.carlos.id, monday, 10);
    await bookAs("miercoles", t.ana.id, addDaysToDate(monday, 2), 12);
    await bookAs("domingoTarde", nocturno.id, sunday, 23, 30); // en UTC ya es el lunes siguiente
    await bookAs("despues", nocturno.id, addDaysToDate(monday, 7), 0); // lunes siguiente 00:00: fuera
    await cancelAppointment(t.owner, t.business.id, ids.miercoles!, {}, ctx);
  });

  it("devuelve exactamente las citas de la semana local (lunes 00:00 → lunes siguiente 00:00) agrupadas por día local", async () => {
    const w = await getAgendaWeek(t.employee, t.business.id, { date: addDaysToDate(monday, 3) });
    expect(w.weekStart).toBe(monday);
    expect(w.weekEnd).toBe(addDaysToDate(monday, 6));
    expect(w.days.map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDaysToDate(monday, i)));
    expect(w.rangeStart.toISOString()).toBe(at(monday, 0).toISOString());
    const all = w.days.flatMap((d) => d.appointments.map((a) => a.id));
    expect(all.sort()).toEqual([ids.lunes, ids.miercoles, ids.domingoTarde].sort());
    expect(w.days[0]!.appointments.map((a) => a.id)).toEqual([ids.lunes]);
    expect(w.days[6]!.appointments.map((a) => a.id)).toEqual([ids.domingoTarde]);
    expect(w.days[0]!.appointments[0]).toMatchObject({ customerFirstName: "lunes", professionalName: "Carlos", serviceName: "Barba", status: "PENDING", isGuest: true });
    // La cancelada se lista pero no cuenta.
    expect(w.days[2]!).toMatchObject({ count: 0 });
    expect(w.days[2]!.appointments.map((a) => a.status)).toEqual(["CANCELLED"]);
    expect(w.days[0]!.count).toBe(1);
  });

  it("filtra por varios barberos; un barbero de otro negocio se ignora; solo ajenos = todos", async () => {
    const w = await getAgendaWeek(t.owner, t.business.id, { date: monday, professionalIds: [t.carlos.id, nocturno.id] });
    expect(w.selectedIds.sort()).toEqual([t.carlos.id, nocturno.id].sort());
    expect(w.professionals.map((p) => p.id).sort()).toEqual([t.carlos.id, nocturno.id].sort());
    expect(w.days.flatMap((d) => d.appointments.map((a) => a.id)).sort()).toEqual([ids.lunes, ids.domingoTarde].sort());
    expect(w.options.map((p) => p.id)).toEqual(expect.arrayContaining([t.carlos.id, t.ana.id, nocturno.id]));

    const other = await setup();
    const mixed = await getAgendaWeek(t.owner, t.business.id, { date: monday, professionalIds: [other.carlos.id, t.ana.id] });
    expect(mixed.selectedIds).toEqual([t.ana.id]);
    expect(mixed.options.map((p) => p.id)).not.toContain(other.carlos.id);
    expect(mixed.days.flatMap((d) => d.appointments.map((a) => a.id))).toEqual([ids.miercoles]);
    const onlyForeign = await getAgendaWeek(t.owner, t.business.id, { date: monday, professionalIds: [other.carlos.id] });
    expect(onlyForeign.selectedIds).toEqual([]);
    expect(onlyForeign.days.flatMap((d) => d.appointments)).toHaveLength(3);
    await expect(getAgendaWeek(t.owner, t.business.id, { professionalIds: ["no-es-uuid"] })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("la vista de día también acepta varios barberos (y el parámetro único de antes)", async () => {
    const d = await getAgendaDay(t.owner, t.business.id, { date: monday, professionalIds: [t.carlos.id, t.ana.id] });
    expect(d.selectedIds.sort()).toEqual([t.carlos.id, t.ana.id].sort());
    expect(d.professionals.map((p) => p.id).sort()).toEqual([t.carlos.id, t.ana.id].sort());
    expect(d.appointments.map((a) => a.id)).toEqual([ids.lunes]);
    const single = await getAgendaDay(t.owner, t.business.id, { date: monday, professionalId: nocturno.id });
    expect(single.professionals.map((p) => p.id)).toEqual([nocturno.id]);
    expect(single.appointments).toEqual([]);
    expect(single.options.length).toBeGreaterThanOrEqual(3);
  });

  it("días libres y barberos inactivos: el inactivo aparece solo si tiene citas en la semana", async () => {
    await addTimeOff(t.owner, t.business.id, t.ana.id, { startDate: addDaysToDate(monday, 4), endDate: addDaysToDate(monday, 4) }, ctx);
    const w = await getAgendaWeek(t.owner, t.business.id, { date: monday });
    expect(w.days[4]!.off).toEqual([{ id: t.ana.id, name: "Ana", kind: "TIME_OFF" }]);
    expect(w.days[4]!.closed).toBe(false);

    await setProfessionalActive(t.owner, t.business.id, nocturno.id, { active: false }, ctx);
    const libre = await createProfessional(t.owner, t.business.id, { name: "Sin citas" }, ctx);
    await setProfessionalActive(t.owner, t.business.id, libre.id, { active: false }, ctx);
    const after = await getAgendaWeek(t.owner, t.business.id, { date: monday });
    expect(after.options.find((p) => p.id === nocturno.id)).toMatchObject({ active: false });
    expect(after.options.map((p) => p.id)).not.toContain(libre.id);
    // La semana siguiente el nocturno solo tiene la de las 00:00 del lunes: sigue apareciendo; la otra semana no.
    const next = await getAgendaWeek(t.owner, t.business.id, { date: addDaysToDate(monday, 7) });
    expect(next.options.map((p) => p.id)).toContain(nocturno.id);
    const later = await getAgendaWeek(t.owner, t.business.id, { date: addDaysToDate(monday, 14) });
    expect(later.options.map((p) => p.id)).not.toContain(nocturno.id);
    // Sin turno: un barbero sin horario esa semana figura como "no trabaja" todos los días.
    const sinHorario = await createProfessional(t.owner, t.business.id, { name: "Sin horario" }, ctx);
    const only = await getAgendaWeek(t.owner, t.business.id, { date: monday, professionalIds: [sinHorario.id] });
    expect(only.days.every((d) => d.closed && d.off[0]!.kind === "NO_SHIFT")).toBe(true);
  });

  it("permisos: el empleado lee; el dueño de otro negocio recibe NOT_FOUND (convención de assertPermission)", async () => {
    await expect(getAgendaWeek(t.employee, t.business.id, {})).resolves.toBeDefined();
    const other = await setup();
    await expect(getAgendaWeek(other.owner, t.business.id, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Vista semanal: los inactivos no cuentan para \"Libre\" ni \"Nadie atiende\" (INC-12, revisión PO B-1)", () => {
  it("domingo sin activos con turno: closed aunque un inactivo con turno el domingo tenga cita; el inactivo nunca sale como libre", async () => {
    const t = await setup();
    const MON_SAT = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
    for (const p of [t.carlos, t.ana]) await replaceWeeklySchedule(t.owner, t.business.id, p.id, { shifts: MON_SAT }, ctx);
    const inactivo = await createProfessional(t.owner, t.business.id, { name: "Inactivo" }, ctx);
    await replaceWeeklySchedule(t.owner, t.business.id, inactivo.id, { shifts: [{ weekday: 0, start: "08:00", end: "20:00" }] }, ctx);
    const monday = weekStartOf(day(14));
    const sunday = addDaysToDate(monday, 6);
    const cita = await createAppointment(t.owner, t.business.id, { professionalId: inactivo.id, serviceId: t.corte.id, startsAt: at(sunday, 10).toISOString(), guestName: "Domingo" }, ctx);
    await setProfessionalActive(t.owner, t.business.id, inactivo.id, { active: false }, ctx);

    const w = await getAgendaWeek(t.owner, t.business.id, { date: monday });
    expect(w.professionals.find((p) => p.id === inactivo.id)).toMatchObject({ active: false }); // aparece por su cita
    const dom = w.days[6]!;
    expect(dom.appointments.map((a) => a.id)).toEqual([cita.id]);
    expect(dom.closed).toBe(true);
    expect(dom.off.map((o) => o.id).sort()).toEqual([t.carlos.id, t.ana.id].sort());
    for (const d of w.days) expect(d.off.map((o) => o.id)).not.toContain(inactivo.id);
    expect(w.days[0]!).toMatchObject({ closed: false, off: [] });

    // Filtro explícito a solo el inactivo: no se marca "Nadie atiende" ni "Libre"; se ven sus citas.
    const solo = await getAgendaWeek(t.owner, t.business.id, { date: monday, professionalIds: [inactivo.id] });
    expect(solo.days.every((d) => !d.closed && d.off.length === 0)).toBe(true);
    expect(solo.days[6]!.appointments.map((a) => a.id)).toEqual([cita.id]);
  });
});

describe("Revisión de la agenda (auto-actualización)", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  const rev = (input: Parameters<typeof getAgendaRevision>[2]) => getAgendaRevision(t.owner, t.business.id, input);

  it("cambia al entrar o cambiar una cita, es estable sin cambios y respeta semana y barbero", async () => {
    const date = day(2);
    const week = { view: "semana" as const, date };

    const r0 = await rev(week);
    const a = await book(t, t.owner, { startsAt: at(date, 9).toISOString(), profileId: t.profileId });
    const r1 = await rev(week);
    expect(r1).not.toBe(r0); // entró una cita
    expect(await rev(week)).toBe(r1); // sin cambios: misma huella

    // Confirmar la cita cambia la huella (misma cantidad, otra última modificación).
    await confirmAppointment(t.owner, t.business.id, a.id, { expectedStatus: a.status, expectedStartsAt: a.startsAt.toISOString() }, ctx);
    const r2 = await rev(week);
    expect(r2).not.toBe(r1);

    // Una semana lejana no se ve afectada por una cita de esta semana.
    const farWeek = { view: "semana" as const, date: day(40) };
    const far0 = await rev(farWeek);
    await book(t, t.owner, { startsAt: at(date, 11).toISOString(), profileId: t.profileId });
    expect(await rev(farWeek)).toBe(far0);

    // Filtrada en Ana: una cita de Carlos (la que crea `book`) no cambia su huella.
    const ana = { view: "semana" as const, date, professionalIds: [t.ana.id] };
    const ana0 = await rev(ana);
    await book(t, t.owner, { startsAt: at(date, 13).toISOString(), profileId: t.profileId });
    expect(await rev(ana)).toBe(ana0);
  });
});
