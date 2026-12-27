import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp } from "@/server/modules/loyalty/service";
import { createCatalogService, createProfessional, updateCatalogService } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { getAgendaTodaySummary, getAppointmentStats } from "@/server/modules/barbershop/stats-service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica"; // UTC-6
const D = "2026-03-02"; // lunes
const D1 = addDaysToDate(D, 1);
const D0 = addDaysToDate(D, -1);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);

type Svc = { id: string; name: string; durationMinutes: number };

async function joinCustomer(slug: string, programId: string, name: string) {
  const tag = key().slice(2, 12);
  const joined = await joinProgram(slug, programId, { cedula: cedula(), name, email: `kpi-${tag}@test.local`, acceptTerms: true }, { ...ctx, ip: `kpi-${tag}` }, null);
  if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
  return joined.cardId;
}

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } }));
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  const ana = await createProfessional(t.owner, t.business.id, { name: "Ana" }, ctx);
  // Lunes: Carlos con turno partido; Ana de 10 a 14.
  await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: [{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "13:00", end: "18:00" }] }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, ana.id, { shifts: [{ weekday: 1, start: "10:00", end: "14:00" }] }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "50" }, ctx);
  const barba = await createCatalogService(t.owner, t.business.id, { name: "Barba", durationMinutes: "20", price: "30" }, ctx);
  const program = await createActiveProgram(t.owner, t.business.id);
  const cardIds = {
    marta: await joinCustomer(t.business.slug, program.id, "Marta"),
    luis: await joinCustomer(t.business.slug, program.id, "Luis"),
    sofia: await joinCustomer(t.business.slug, program.id, "Sofía"),
  };
  const cards = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findMany({ where: { id: { in: Object.values(cardIds) } } }));
  const profile = (cardId: string) => cards.find((c) => c.id === cardId)!.profileId;
  return {
    ...t,
    carlos,
    ana,
    corte,
    barba,
    marta: profile(cardIds.marta),
    luis: profile(cardIds.luis),
    sofia: profile(cardIds.sofia),
    martaCard: cardIds.marta,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Inserta una cita en el estado indicado (datos sembrados: fechas pasadas sin pasar por las transiciones). */
async function seed(
  t: Setup,
  a: {
    professionalId: string;
    service: Svc;
    startsAt: Date;
    status: AppointmentStatus;
    priceCents: number | null;
    profileId?: string;
    walkIn?: boolean;
    voided?: boolean;
  },
) {
  const end = new Date(a.startsAt.getTime() + a.service.durationMinutes * 60_000);
  return withTenant(t.business.id, (tx) =>
    tx.appointment.create({
      data: {
        businessId: t.business.id,
        professionalId: a.professionalId,
        serviceId: a.service.id,
        profileId: a.profileId ?? null,
        guestName: a.profileId ? null : a.walkIn ? "Cliente sin cita" : "Invitado",
        startsAt: a.startsAt,
        endsAt: end,
        serviceName: a.service.name,
        durationMinutes: a.service.durationMinutes,
        priceCents: a.priceCents,
        status: a.status,
        isWalkIn: a.walkIn ?? false,
        completedAt: a.status === "COMPLETED" ? end : null,
        noShowAt: a.status === "NO_SHOW" ? end : null,
        cancelledAt: a.status === "CANCELLED" ? a.startsAt : null,
        attendanceVoidedAt: a.voided ? end : null,
        attendanceVoidReason: a.voided ? "Marcada por error" : null,
      },
    }),
  );
}

describe("Indicadores de citas: rango, estados, visitas, ocupación e ingresos", () => {
  let t: Setup;

  beforeAll(async () => {
    t = await setup();
    const { carlos, ana, corte, barba, marta, luis, sofia } = t;
    expect([corte.priceCents, barba.priceCents]).toEqual([5000, 3000]);
    // Carlos, día D
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 9), status: "COMPLETED", priceCents: 5000, profileId: marta });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 9, 30), status: "COMPLETED", priceCents: 5000, profileId: luis });
    await seed(t, { professionalId: carlos.id, service: barba, startsAt: at(D, 10), status: "COMPLETED", priceCents: 3000 }); // invitado
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 10, 30), status: "COMPLETED", priceCents: 5000, profileId: sofia, voided: true });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 13), status: "NO_SHOW", priceCents: 5000, profileId: luis });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 13, 30), status: "CANCELLED", priceCents: 5000 });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 14), status: "PENDING", priceCents: 5000 });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D, 14, 30), status: "CONFIRMED", priceCents: 5000, profileId: marta });
    await seed(t, { professionalId: carlos.id, service: barba, startsAt: at(D, 15), status: "COMPLETED", priceCents: 3000, walkIn: true });
    // Ana, día D: Marta vuelve el mismo día (misma visita).
    await seed(t, { professionalId: ana.id, service: barba, startsAt: at(D, 10), status: "COMPLETED", priceCents: 3000, profileId: marta });
    await seed(t, { professionalId: ana.id, service: barba, startsAt: at(D, 11), status: "NO_SHOW", priceCents: 3000 });
    // Bordes del día local: 23:30 del día anterior (05:30Z del día D) y 23:30 del día D (05:30Z del día siguiente).
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D0, 23, 30), status: "COMPLETED", priceCents: 5000 });
    await seed(t, { professionalId: ana.id, service: corte, startsAt: at(D, 23, 30), status: "CANCELLED", priceCents: 5000 });
    // Bloqueo de Carlos 11:00–14:00 (cruza el corte del mediodía).
    await withTenant(t.business.id, (tx) =>
      tx.professionalTimeOff.create({ data: { businessId: t.business.id, professionalId: carlos.id, startsAt: at(D, 11), endsAt: at(D, 14) } }),
    );
    // El precio del corte sube después: las citas ya atendidas conservan su precio copiado.
    const updated = await updateCatalogService(t.owner, t.business.id, corte.id, { name: "Corte", durationMinutes: "30", price: "80" }, ctx);
    expect(updated.priceCents).toBe(8000);
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(D1, 9), status: "COMPLETED", priceCents: 8000, profileId: marta });
  });

  it("día D: conteo por estado (anuladas fuera de Atendidas), llegadas sin cita, no asistencia e ingreso estimado", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D });
    expect(s.counts).toEqual({
      total: 10,
      pending: 1,
      confirmed: 1,
      completed: 5,
      attendanceVoided: 1,
      cancelled: 2,
      noShow: 2,
      walkIns: 1,
      anonymousVisits: 2,
    });
    expect(s.noShowRate).toBeCloseTo(2 / 7, 10);
    expect(s.estimatedRevenueCents).toBe(19000); // 2 cortes a 50 (precio copiado, no 80) + 3 barbas a 30
    expect(s.topServices).toEqual([
      { serviceId: t.barba.id, name: "Barba", completed: 3, revenueCents: 9000 },
      { serviceId: t.corte.id, name: "Corte", completed: 2, revenueCents: 10000 },
    ]);
    expect(s.series).toEqual([{ day: D, completed: 5, booked: 10 }]);
  });

  it("visitas por día: Marta con dos citas el mismo día = 1; la anulada no cuenta; invitados aparte", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D });
    expect(s.visits).toEqual({ total: 4, customerDays: 2, anonymous: 2, customers: 2, recurringCustomers: null });
  });

  it("recurrentes: 2 o más días distintos con visita dentro del rango; \"—\" (null) con menos de 14 días", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D1 });
    expect(s.visits).toEqual({ total: 5, customerDays: 3, anonymous: 2, customers: 2, recurringCustomers: null });
    // 14 días (D-6 … D+7): Marta vino el día D y el D+1 → 1 recurrente. El invitado del día anterior suma una visita.
    const wide = await getAppointmentStats(t.owner, t.business.id, { from: addDaysToDate(D, -6), to: addDaysToDate(D, 7) });
    expect(wide.visits).toEqual({ total: 6, customerDays: 3, anonymous: 3, customers: 2, recurringCustomers: 1 });
    expect(s.estimatedRevenueCents).toBe(27000);
    expect(s.series).toEqual([
      { day: D, completed: 5, booked: 10 },
      { day: D1, completed: 1, booked: 1 },
    ]);
  });

  it("ocupación por barbero: turno partido menos el bloqueo; minutos de PENDING, CONFIRMED y COMPLETED sin anuladas", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D });
    const row = (id: string) => s.byProfessional.find((p) => p.id === id);
    // Carlos: 3 h + 5 h − (1 h + 1 h de bloqueo) = 360 min; reservados 30+30+20+30+30+20 = 160 (la anulada no cuenta).
    expect(row(t.carlos.id)).toMatchObject({ completed: 4, bookedMinutes: 160, availableMinutes: 360 });
    expect(row(t.carlos.id)!.occupancy).toBeCloseTo(160 / 360, 10);
    // Ana: 10–14 = 240 min; solo la barba atendida (la de NO_SHOW y la cancelada no ocupan).
    expect(row(t.ana.id)).toMatchObject({ completed: 1, bookedMinutes: 20, availableMinutes: 240 });
    expect(s.occupancy).toEqual({ bookedMinutes: 180, availableMinutes: 600, rate: 0.3 });
  });

  it("filtro por barbero", async () => {
    const s = await getAppointmentStats(t.employee, t.business.id, { from: D, to: D, professionalId: t.ana.id });
    expect(s.counts).toEqual({
      total: 2,
      pending: 0,
      confirmed: 0,
      completed: 1,
      attendanceVoided: 0,
      cancelled: 1,
      noShow: 1,
      walkIns: 0,
      anonymousVisits: 0,
    });
    expect(s.noShowRate).toBeNull(); // muestra < 5
    expect(s.visits).toEqual({ total: 1, customerDays: 1, anonymous: 0, customers: 1, recurringCustomers: null }); // rango de 1 día
    expect(s.byProfessional.map((p) => p.id)).toEqual([t.ana.id]);
    expect(s.topServices).toEqual([{ serviceId: t.barba.id, name: "Barba", completed: 1 }]); // EMPLOYEE: sin ingresos
    // El filtro sigue ofreciendo a todos los barberos.
    expect(s.professionals.map((p) => p.name).sort()).toEqual(["Ana", "Carlos"]);
  });

  it("ingresos solo con report:read: el EMPLOYEE no los recibe en el resultado", async () => {
    const owner = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D });
    expect(owner.estimatedRevenueCents).toBe(19000);
    expect(owner.topServices.every((x) => typeof x.revenueCents === "number")).toBe(true);
    const employee = await getAppointmentStats(t.employee, t.business.id, { from: D, to: D });
    expect(employee).not.toHaveProperty("estimatedRevenueCents");
    expect(employee.counts).not.toHaveProperty("estimatedRevenueCents");
    expect(employee.topServices).toHaveLength(2);
    for (const x of employee.topServices) expect(x).not.toHaveProperty("revenueCents");
    for (const p of employee.byProfessional) expect(Object.keys(p).some((key) => /revenue/i.test(key))).toBe(false);
    expect(JSON.stringify(employee)).not.toMatch(/revenue/i);
    const summary = await getAgendaTodaySummary(t.employee, t.business.id);
    expect(JSON.stringify(summary)).not.toMatch(/revenue/i);
  });

  it("cortes de día en la zona del negocio", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: D0, to: D0 });
    expect(s.counts).toMatchObject({ total: 1, completed: 1, anonymousVisits: 1, cancelled: 0 });
    // Domingo: ningún barbero trabaja.
    expect(s.occupancy).toEqual({ bookedMinutes: 30, availableMinutes: 0, rate: null });
  });

  it("sin fechas: hoy en la zona del negocio", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, {}, at(D, 23, 45)); // 05:45Z del día siguiente
    expect([s.from, s.to]).toEqual([D, D]);
    expect(s.counts.total).toBe(10);
  });

  it("rango de más de 92 días o invertido → VALIDATION", async () => {
    await expect(getAppointmentStats(t.owner, t.business.id, { from: "2026-01-01", to: "2026-04-02" })).resolves.toMatchObject({ from: "2026-01-01" });
    await expect(getAppointmentStats(t.owner, t.business.id, { from: "2026-01-01", to: "2026-04-03" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(getAppointmentStats(t.owner, t.business.id, { from: D1, to: D })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(getAppointmentStats(t.owner, t.business.id, { from: "2026-13-01" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("otro negocio → NOT_FOUND (también con un barbero ajeno)", async () => {
    const other = await createTenantWithStaff({ category: "BARBERSHOP" });
    await expect(getAppointmentStats(other.owner, t.business.id, { from: D, to: D })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreign = await createProfessional(other.owner, other.business.id, { name: "Ajeno" }, ctx);
    await expect(getAppointmentStats(t.owner, t.business.id, { from: D, to: D, professionalId: foreign.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Y el otro negocio no ve citas del primero.
    const mine = await getAppointmentStats(other.owner, other.business.id, { from: D, to: D });
    expect(mine.counts.total).toBe(0);
    expect(mine.visits.total).toBe(0);
  });

  it("EMPLOYEE puede leer; con el módulo apagado → NOT_FOUND y sin resumen en el inicio", async () => {
    await expect(getAppointmentStats(t.employee, t.business.id, { from: D, to: D })).resolves.toMatchObject({ counts: { completed: 5 } });
    const cafe = await createTenantWithStaff({ category: "CAFE" });
    await expect(getAppointmentStats(cafe.owner, cafe.business.id, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await getAgendaTodaySummary(cafe.owner, cafe.business.id)).toBeNull();
  });
});

describe("Hoy en la agenda y deduplicación de visitas con sello por QR", () => {
  let t: Setup;
  let today: string;
  const now = () => at(today, 12);

  beforeAll(async () => {
    t = await setup();
    today = todayIn(TZ);
    const { carlos, corte, marta } = t;
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(today, 8), status: "COMPLETED", priceCents: 5000, profileId: marta });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(today, 10), status: "PENDING", priceCents: 5000 });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(today, 15), status: "PENDING", priceCents: 5000, profileId: t.luis });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(today, 16), status: "CONFIRMED", priceCents: 5000 });
    await seed(t, { professionalId: carlos.id, service: corte, startsAt: at(today, 17), status: "CANCELLED", priceCents: 5000 });
    // Marta además recibe un sello por QR hoy: misma visita.
    await addStamp(t.employee, t.business.id, { cardId: t.martaCard, idempotencyKey: key() }, ctx);
  });

  it("cita atendida + sello por QR el mismo día = 1 visita", async () => {
    const s = await getAppointmentStats(t.owner, t.business.id, { from: today, to: today });
    expect(s.visits).toEqual({ total: 1, customerDays: 1, anonymous: 0, customers: 1, recurringCustomers: null }); // rango de 1 día
  });

  it("resumen del día y próximas citas activas (EMPLOYEE)", async () => {
    const s = await getAgendaTodaySummary(t.employee, t.business.id, now());
    expect(s).not.toBeNull();
    expect(s!.today).toBe(today);
    expect(s!.counts).toMatchObject({ total: 4, pending: 2, confirmed: 1, completed: 1, cancelled: 1, noShow: 0 });
    // La de las 10:00 ya terminó (son las 12:00): no aparece como próxima.
    expect(s!.next.map((a) => [a.startsAt.getTime(), a.customerName, a.professionalName])).toEqual([
      [at(today, 15).getTime(), "Luis", "Carlos"],
      [at(today, 16).getTime(), "Invitado", "Carlos"],
    ]);
  });
});

describe("Servicios sin precio (sesiones de un paquete)", () => {
  it("no suman al ingreso estimado y cuentan en los servicios con ingreso 0", async () => {
    const t = await setup();
    const sesion = await createCatalogService(t.owner, t.business.id, { name: "Sesión de paquete", durationMinutes: "30", price: "" }, ctx);
    expect(sesion.priceCents).toBeNull();
    await seed(t, { professionalId: t.carlos.id, service: sesion, startsAt: at(D, 9), status: "COMPLETED", priceCents: null });
    await seed(t, { professionalId: t.carlos.id, service: sesion, startsAt: at(D, 9, 30), status: "COMPLETED", priceCents: null });
    await seed(t, { professionalId: t.carlos.id, service: t.corte, startsAt: at(D, 10), status: "COMPLETED", priceCents: 5000 });

    const s = await getAppointmentStats(t.owner, t.business.id, { from: D, to: D });
    expect(s.counts.completed).toBe(3);
    expect(s.estimatedRevenueCents).toBe(5000);
    expect(s.topServices).toEqual([
      { serviceId: sesion.id, name: "Sesión de paquete", completed: 2, revenueCents: 0 },
      { serviceId: t.corte.id, name: "Corte", completed: 1, revenueCents: 5000 },
    ]);
  });
});
