import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp } from "@/server/modules/loyalty/service";
import {
  cancelAppointment,
  completeAppointment,
  confirmAppointment,
  createAppointment,
  findSlots,
  getAgendaDay,
  getAppointment,
  markNoShow,
  registerWalkIn,
  rescheduleAppointment,
  voidAttendance,
} from "@/server/modules/barbershop/agenda-service";
import { createCatalogService, createProfessional, setProfessionalActive } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { getCustomerVisits } from "@/server/modules/barbershop/visits";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } }));
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const joinCtx = { ...ctx, ip: `asist-${key().slice(2, 12)}` };
  const email = `asist-${key().slice(2, 12)}@test.local`;
  const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Marta Cliente", email, acceptTerms: true }, joinCtx, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
  return { ...t, carlos, corte, profileId: card.profileId, cardId: card.id };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const book = (t: Setup, startsAt: Date, extra: Record<string, unknown> = {}) =>
  createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: startsAt.toISOString(), guestName: "Invitado", ...extra }, ctx);
const expected = (a: { status: string; startsAt: Date }) => ({ expectedStatus: a.status, expectedStartsAt: a.startsAt.toISOString() });
const events = (businessId: string, appointmentId: string) =>
  withTenant(businessId, (tx) => tx.appointmentEvent.findMany({ where: { appointmentId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));

describe("Completar y No asistió: ventanas en la zona del negocio", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("completar desde 30 min antes del inicio; antes, PRECONDITION con la hora", async () => {
    const a = await book(t, at(day(2), 10));
    await expect(completeAppointment(t.owner, t.business.id, a.id, expected(a), ctx, minutes(a.startsAt, -31))).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("09:30"),
    });
    const done = await completeAppointment(t.employee, t.business.id, a.id, expected(a), ctx, minutes(a.startsAt, -30));
    expect(done).toMatchObject({ status: "COMPLETED", completedById: t.employee.userId });
    expect(done.completedAt?.getTime()).toBe(minutes(a.startsAt, -30).getTime());
    // Doble clic: sin error ni evento repetido.
    await completeAppointment(t.employee, t.business.id, a.id, expected(a), ctx, minutes(a.startsAt, -29));
    expect((await events(t.business.id, a.id)).map((e) => e.type)).toEqual(["CREATED", "COMPLETED"]);
  });

  it("completar solo hasta el fin del día local de la cita", async () => {
    const a = await book(t, at(day(2), 11));
    await expect(completeAppointment(t.owner, t.business.id, a.id, {}, ctx, at(day(3), 0))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(completeAppointment(t.owner, t.business.id, a.id, {}, ctx, at(day(2), 23, 59))).resolves.toMatchObject({ status: "COMPLETED" });
  });

  it("No asistió desde inicio + 15 (CA-CIT-04); llegó tarde → completar el mismo día (CA-CIT-05)", async () => {
    const a = await book(t, at(day(2), 12));
    await expect(markNoShow(t.employee, t.business.id, a.id, expected(a), ctx, at(day(2), 12, 5))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const ns = await markNoShow(t.employee, t.business.id, a.id, expected(a), ctx, at(day(2), 12, 16));
    expect(ns).toMatchObject({ status: "NO_SHOW" });
    expect(ns.noShowAt).toBeInstanceOf(Date);
    const late = await completeAppointment(t.employee, t.business.id, a.id, expected(ns), ctx, at(day(2), 18));
    expect(late.status).toBe("COMPLETED");
    expect(late.noShowAt).toBeInstanceOf(Date); // se conserva la marca
    expect((await events(t.business.id, a.id)).map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ["CREATED", null, "PENDING"],
      ["NO_SHOW", "PENDING", "NO_SHOW"],
      ["COMPLETED", "NO_SHOW", "COMPLETED"],
    ]);

    const b = await book(t, at(day(2), 13));
    await markNoShow(t.owner, t.business.id, b.id, {}, ctx, at(day(2), 13, 20));
    await expect(completeAppointment(t.owner, t.business.id, b.id, {}, ctx, at(day(3), 9))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    // Estados finales.
    await expect(cancelAppointment(t.owner, t.business.id, b.id, {}, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(markNoShow(t.owner, t.business.id, a.id, {}, ctx, at(day(2), 19))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(4), 10).toISOString() }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("la agenda informa qué se puede hacer y desde cuándo", async () => {
    const a = await book(t, at(day(5), 10));
    const before = await getAgendaDay(t.owner, t.business.id, { date: day(5) }, minutes(a.startsAt, -60));
    expect(before.appointments.find((x) => x.id === a.id)).toMatchObject({ completeProblem: "TOO_EARLY", noShowProblem: "TOO_EARLY" });
    const after = await getAgendaDay(t.owner, t.business.id, { date: day(5) }, minutes(a.startsAt, 20));
    expect(after.appointments.find((x) => x.id === a.id)).toMatchObject({ completeProblem: null, noShowProblem: null });
  });

  it("pantalla desactualizada: estado u hora distintos → CONFLICT \"La cita cambió\"", async () => {
    const a = await book(t, at(day(6), 10));
    await expect(confirmAppointment(t.owner, t.business.id, a.id, { expectedStatus: "CONFIRMED", expectedStartsAt: a.startsAt.toISOString() }, ctx)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "La cita cambió, recarga la agenda.",
    });
    const moved = await rescheduleAppointment(t.owner, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(6), 11).toISOString() }, ctx);
    // La otra pantalla todavía muestra las 10:00.
    for (const action of [
      () => confirmAppointment(t.employee, t.business.id, a.id, expected(a), ctx),
      () => cancelAppointment(t.employee, t.business.id, a.id, { reason: "x", ...expected(a) }, ctx),
      () => completeAppointment(t.employee, t.business.id, a.id, expected(a), ctx, at(day(6), 11)),
      () => markNoShow(t.employee, t.business.id, a.id, expected(a), ctx, at(day(6), 11, 30)),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: "CONFLICT" });
    }
    await expect(confirmAppointment(t.employee, t.business.id, a.id, expected(moved), ctx)).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  it("\"Ya confirmó\" al crear: nace CONFIRMED", async () => {
    const a = await book(t, at(day(7), 10), { confirmed: "on" });
    expect(a.status).toBe("CONFIRMED");
  });
});

describe("El horario atendido o con ausencia no se vuelve a reservar", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("completada antes de tiempo: su horario sigue ocupado (CONFLICT y fuera de findSlots)", async () => {
    const a = await book(t, at(day(2), 10));
    await completeAppointment(t.owner, t.business.id, a.id, {}, ctx, minutes(a.startsAt, -30));
    await expect(book(t, at(day(2), 10))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(book(t, at(day(2), 10, 15))).rejects.toMatchObject({ code: "CONFLICT" });
    const slots = await findSlots(t.owner, t.business.id, { serviceId: t.corte.id, date: day(2), professionalId: t.carlos.id });
    expect(slots.options[0]!.slots.map((s) => s.toISOString())).not.toContain(at(day(2), 10).toISOString());
  });

  it("no asistió: el horario no se libera solo; cancelada sí", async () => {
    const a = await book(t, at(day(2), 12));
    await markNoShow(t.owner, t.business.id, a.id, {}, ctx, at(day(2), 12, 20));
    await expect(book(t, at(day(2), 12))).rejects.toMatchObject({ code: "CONFLICT" });
    const b = await book(t, at(day(2), 14));
    await cancelAppointment(t.owner, t.business.id, b.id, {}, ctx);
    await expect(book(t, at(day(2), 14))).resolves.toBeDefined();
  });

  it("reprogramar encima de una atendida: CONFLICT", async () => {
    const a = await book(t, at(day(3), 10));
    await completeAppointment(t.owner, t.business.id, a.id, {}, ctx, minutes(a.startsAt, -10));
    const b = await book(t, at(day(3), 15));
    await expect(rescheduleAppointment(t.owner, t.business.id, b.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(3), 10).toISOString() }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("Llegada sin cita (walk-in)", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("crea una cita COMPLETED que empieza ahora (redondeado a 5 min), aun fuera de horario", async () => {
    const now = at(day(3), 6, 7); // antes del turno de las 08:00
    const w = await registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: t.profileId }, ctx, now);
    expect(w).toMatchObject({ status: "COMPLETED", isWalkIn: true, profileId: t.profileId, serviceName: "Corte", priceCents: 750_000 });
    expect(w.startsAt.toISOString()).toBe(at(day(3), 6, 5).toISOString());
    expect(w.completedAt?.toISOString()).toBe(now.toISOString());
    expect((await events(t.business.id, w.id)).map((e) => [e.type, e.toStatus, e.actorName])).toEqual([["WALK_IN", "COMPLETED", t.employee.name]]);
  });

  it("servicio sin precio (sesión de un paquete): la visita se registra sin precio", async () => {
    const sesion = await createCatalogService(t.owner, t.business.id, { name: "Sesión de paquete", durationMinutes: "30", price: "" }, ctx);
    const w = await registerWalkIn(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: sesion.id }, ctx, at(day(4), 10, 2));
    expect(w).toMatchObject({ status: "COMPLETED", serviceName: "Sesión de paquete", priceCents: null });
  });

  it("cliente opcional: sin datos se guarda como \"Cliente sin cita\"; con invitado, su nombre", async () => {
    const now = at(day(3), 16, 2);
    const anon = await registerWalkIn(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id }, ctx, now);
    expect(anon).toMatchObject({ profileId: null, guestName: "Cliente sin cita" });
    const guest = await registerWalkIn(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, guestName: "Pepe", guestPhone: "8000-1111" }, ctx, now);
    expect(guest).toMatchObject({ guestName: "Pepe", guestPhone: "8000-1111" });
    // Ocupa el horario para reservas nuevas.
    await expect(book(t, at(day(3), 16))).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("barbero inactivo: VALIDATION; de otro negocio: NOT_FOUND", async () => {
    const other = await setup();
    const extra = await createProfessional(t.owner, t.business.id, { name: "Temporal" }, ctx);
    await setProfessionalActive(t.owner, t.business.id, extra.id, { active: false }, ctx);
    await expect(registerWalkIn(t.owner, t.business.id, { professionalId: extra.id, serviceId: t.corte.id }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(registerWalkIn(t.owner, t.business.id, { professionalId: other.carlos.id, serviceId: t.corte.id }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(registerWalkIn(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: other.profileId }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Historial (appointment_events)", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("registra cada acción con actor, horario anterior y nuevo, y motivo", async () => {
    const a = await book(t, at(day(2), 10));
    await rescheduleAppointment(t.employee, t.business.id, a.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(2), 11).toISOString() }, ctx);
    await confirmAppointment(t.owner, t.business.id, a.id, {}, ctx);
    await cancelAppointment(t.owner, t.business.id, a.id, { reason: "Viaje" }, ctx);
    const detail = await getAppointment(t.owner, t.business.id, a.id);
    expect(detail.events.map((e) => e.type)).toEqual(["CREATED", "RESCHEDULED", "CONFIRMED", "CANCELLED"]);
    const resched = detail.events[1]!;
    expect(resched.actorName).toBe(t.employee.name);
    expect(resched.data).toMatchObject({
      from: { startsAt: at(day(2), 10).toISOString(), professionalName: "Carlos" },
      to: { startsAt: at(day(2), 11).toISOString(), professionalName: "Carlos" },
    });
    expect(detail.events[3]).toMatchObject({ fromStatus: "CONFIRMED", toStatus: "CANCELLED", data: { reason: "Viaje" } });
  });

  it("no se puede modificar ni borrar (trigger), ni ver desde otro negocio", async () => {
    const a = await book(t, at(day(2), 15));
    const [e] = await events(t.business.id, a.id);
    await expect(withTenant(t.business.id, (tx) => tx.appointmentEvent.update({ where: { id: e!.id }, data: { actorName: "otro" } }))).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.appointmentEvent.deleteMany({ where: { appointmentId: a.id } }))).rejects.toThrow();
    await expect(withPlatform((tx) => tx.$executeRaw`UPDATE appointment_events SET actor_name = 'x' WHERE id = ${e!.id}::uuid`)).rejects.toThrow();
    expect(await events(t.business.id, a.id)).toHaveLength(1);
    const other = await setup();
    expect(await withTenant(other.business.id, (tx) => tx.appointmentEvent.count({ where: { appointmentId: a.id } }))).toBe(0);
    expect(await prismaBase().appointmentEvent.count()).toBe(0);
  });

  it("purgar el negocio borra el historial en cascada (única excepción del trigger)", async () => {
    const x = await setup();
    await book(x, at(day(2), 10));
    await withPlatform(async (tx) => {
      await tx.stampTransaction.deleteMany({ where: { businessId: x.business.id } });
      await tx.reward.deleteMany({ where: { businessId: x.business.id } });
      await tx.loyaltyCard.deleteMany({ where: { businessId: x.business.id } });
      await tx.business.delete({ where: { id: x.business.id } });
    });
    expect(await withPlatform((tx) => tx.appointmentEvent.count({ where: { businessId: x.business.id } }))).toBe(0);
  });
});

describe("Anular asistencia (CIT-RN-15)", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("propietario o administrador dentro de 24 h; el empleado no; después de 24 h tampoco", async () => {
    const a = await book(t, at(day(2), 10), { guestName: undefined, profileId: t.profileId });
    const done = await completeAppointment(t.employee, t.business.id, a.id, {}, ctx, at(day(2), 10));
    await expect(voidAttendance(t.employee, t.business.id, a.id, {}, ctx, at(day(2), 11))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(voidAttendance(t.owner, t.business.id, a.id, { reason: "Por error" }, ctx, minutes(done.completedAt!, 24 * 60 + 1))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const managerUser = await createTestUser();
    await addMember(t.business.id, managerUser.id, "MANAGER");
    const manager = await actorFor(managerUser.id);
    const voided = await voidAttendance(manager, t.business.id, a.id, { reason: "Era otro cliente" }, ctx, at(day(2), 11));
    expect(voided).toMatchObject({ status: "COMPLETED", attendanceVoidReason: "Era otro cliente" });
    expect((await events(t.business.id, a.id)).at(-1)?.type).toBe("ATTENDANCE_VOIDED");
    const visits = await getCustomerVisits(t.owner, t.business.id, t.profileId);
    expect(visits?.fromAppointments).toBe(0);
  });
});

describe("Vista customer_visits", () => {
  it("cuenta citas atendidas con perfil y sellos sin cita; excluye invitados, pendientes y otros negocios", async () => {
    const t = await setup();
    const other = await setup();
    const a = await book(t, at(day(2), 10), { guestName: undefined, profileId: t.profileId });
    await completeAppointment(t.owner, t.business.id, a.id, {}, ctx, at(day(2), 10));
    await registerWalkIn(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, profileId: t.profileId }, ctx, at(day(3), 9));
    // Invitado atendido y cita pendiente del cliente: no son visitas.
    const g = await book(t, at(day(2), 11));
    await completeAppointment(t.owner, t.business.id, g.id, {}, ctx, at(day(2), 11));
    await book(t, at(day(4), 10), { guestName: undefined, profileId: t.profileId });
    await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: key() }, ctx);

    const v = await getCustomerVisits(t.employee, t.business.id, t.profileId);
    expect(v).toMatchObject({ total: 3, fromAppointments: 2, fromStamps: 1 });
    expect(v?.lastVisitAt).toBeInstanceOf(Date);

    const rows = await withTenant(t.business.id, (tx) =>
      tx.$queryRaw<{ source: string; appointment_id: string | null; professional_id: string | null }[]>`SELECT source, appointment_id, professional_id FROM customer_visits`,
    );
    expect(rows.filter((r) => r.source === "APPOINTMENT").every((r) => r.appointment_id && r.professional_id === t.carlos.id)).toBe(true);
    expect(rows.map((r) => r.appointment_id)).not.toContain(g.id);

    // RLS: desde otro negocio y sin contexto no se ve nada de este.
    const fromOther = await withTenant(other.business.id, (tx) =>
      tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM customer_visits WHERE business_id = ${t.business.id}::uuid`,
    );
    expect(Number(fromOther[0]!.n)).toBe(0);
    expect((await getCustomerVisits(other.owner, other.business.id, t.profileId))?.total).toBe(0);
    const noContext = await prismaBase().$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM customer_visits`;
    expect(Number(noContext[0]!.n)).toBe(0);
  });

  it("los sellos con clave appt_<id> (INC-05) no se cuentan dos veces", async () => {
    const t = await setup();
    await addStamp(t.employee, t.business.id, { cardId: t.cardId, idempotencyKey: `appt_${key()}` }, ctx);
    expect((await getCustomerVisits(t.owner, t.business.id, t.profileId))?.total).toBe(0);
  });

  it("sin el módulo de citas devuelve null", async () => {
    const t = await createTenantWithStaff();
    const profileId = "00000000-0000-4000-8000-000000000000";
    expect(await getCustomerVisits(t.owner, t.business.id, profileId)).toBeNull();
  });
});

describe("CHECKs de asistencia", () => {
  it("rechazan estados incoherentes", async () => {
    const t = await setup();
    const a = await book(t, at(day(2), 10));
    for (const data of [
      { status: "COMPLETED" as const },
      { completedAt: new Date() },
      { status: "NO_SHOW" as const },
      { isWalkIn: true },
      { attendanceVoidedAt: new Date() },
    ]) {
      await expect(withTenant(t.business.id, (tx) => tx.appointment.update({ where: { id: a.id }, data })), JSON.stringify(data)).rejects.toThrow();
    }
  });
});
