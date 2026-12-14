import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase, disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { createCatalogService, createProfessional, setCatalogServiceActive, setProfessionalActive } from "@/server/modules/barbershop/service";
import {
  addTimeOff,
  getAvailability,
  getProfessionalSchedule,
  removeTimeOff,
  replaceWeeklySchedule,
} from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, weekdayOf } from "@/server/modules/barbershop/scheduling";
import { createTenantWithStaff, createTestBusiness, ctx } from "../support/factories";

afterAll(disconnectPrisma);

/** Primer día con el weekday pedido a partir de una fecha (siempre en el futuro para estas pruebas). */
function nextWeekday(from: string, weekday: number): string {
  let d = from;
  while (weekdayOf(d) !== weekday) d = addDaysToDate(d, 1);
  return d;
}
const MONDAY = nextWeekday("2030-01-01", 1);
const TUESDAY = addDaysToDate(MONDAY, 1);
const split = [
  { weekday: 1, start: "09:00", end: "12:00" },
  { weekday: 1, start: "14:00", end: "18:00" },
];

async function barbershop() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: "America/Costa_Rica" } }));
  const professional = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  const service = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  return { ...t, professional, service };
}

describe("Horario semanal", () => {
  let t: Awaited<ReturnType<typeof barbershop>>;
  beforeAll(async () => {
    t = await barbershop();
  });

  it("reemplaza el horario completo (JSON del formulario) y lo devuelve ordenado, con auditoría", async () => {
    await replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: JSON.stringify([...split].reverse()) }, ctx);
    let s = await getProfessionalSchedule(t.employee, t.business.id, t.professional.id);
    expect(s.timezone).toBe("America/Costa_Rica");
    expect(s.shifts).toEqual([
      { weekday: 1, startMinute: 540, endMinute: 720 },
      { weekday: 1, startMinute: 840, endMinute: 1080 },
    ]);

    await replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: [{ weekday: 6, start: "08:00", end: "13:00" }] }, ctx);
    s = await getProfessionalSchedule(t.owner, t.business.id, t.professional.id);
    expect(s.shifts).toEqual([{ weekday: 6, startMinute: 480, endMinute: 780 }]);

    await replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: "[]" }, ctx);
    expect((await getProfessionalSchedule(t.owner, t.business.id, t.professional.id)).shifts).toEqual([]);

    const audits = await withTenant(t.business.id, (tx) =>
      tx.auditLog.count({ where: { entityId: t.professional.id, action: "professional.schedule_replaced" } }),
    );
    expect(audits).toBe(3);
  });

  it("rechaza turnos solapados, invertidos o mal formados sin tocar el horario guardado", async () => {
    await replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: split }, ctx);
    const overlap = [...split, { weekday: 1, start: "11:00", end: "15:00" }];
    await expect(replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: overlap }, ctx)).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { shifts: ["Lunes: Los turnos se solapan."] },
    });
    for (const bad of [
      [{ weekday: 2, start: "12:00", end: "09:00" }],
      [{ weekday: 2, start: "09:07", end: "10:00" }],
      [{ weekday: 7, start: "09:00", end: "10:00" }],
      [{ weekday: 2, start: "9:00", end: "10:00" }],
      "no es json",
    ]) {
      await expect(replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: bad }, ctx), JSON.stringify(bad)).rejects.toMatchObject({
        code: "VALIDATION",
      });
    }
    const s = await getProfessionalSchedule(t.owner, t.business.id, t.professional.id);
    expect(s.shifts).toHaveLength(2);
  });

  it("dos reemplazos simultáneos no mezclan turnos (el barbero se bloquea)", async () => {
    const a = [{ weekday: 3, start: "08:00", end: "12:00" }];
    const b = [{ weekday: 4, start: "13:00", end: "17:00" }, { weekday: 4, start: "18:00", end: "20:00" }];
    await Promise.all([
      replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: a }, ctx),
      replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: b }, ctx),
    ]);
    const days = new Set((await getProfessionalSchedule(t.owner, t.business.id, t.professional.id)).shifts.map((x) => x.weekday));
    expect([...days].length).toBe(1);
  });
});

describe("Días libres", () => {
  let t: Awaited<ReturnType<typeof barbershop>>;
  beforeAll(async () => {
    t = await barbershop();
  });

  it("agrega días completos y por horas en la zona del negocio, los lista y los quita", async () => {
    const full = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: MONDAY, endDate: TUESDAY, reason: "Vacaciones" }, ctx);
    expect(full.startsAt.toISOString()).toBe(`${MONDAY}T06:00:00.000Z`);
    expect(full.endsAt.toISOString()).toBe(`${addDaysToDate(TUESDAY, 1)}T06:00:00.000Z`);

    const partial = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY, startTime: "13:00", endTime: "15:30" }, ctx);
    expect(partial.startsAt.toISOString()).toBe(`${MONDAY}T19:00:00.000Z`);
    expect(partial.endsAt.toISOString()).toBe(`${MONDAY}T21:30:00.000Z`);

    // Los ya terminados no se listan.
    await withTenant(t.business.id, (tx) =>
      tx.professionalTimeOff.create({
        data: { businessId: t.business.id, professionalId: t.professional.id, startsAt: new Date("2020-01-01T00:00:00Z"), endsAt: new Date("2020-01-02T00:00:00Z") },
      }),
    );
    let s = await getProfessionalSchedule(t.employee, t.business.id, t.professional.id);
    expect(s.timeOff.map((o) => o.id)).toEqual([full.id, partial.id]);
    expect(s.timeOff[0]!.reason).toBe("Vacaciones");

    await removeTimeOff(t.owner, t.business.id, full.id, ctx);
    s = await getProfessionalSchedule(t.owner, t.business.id, t.professional.id);
    expect(s.timeOff.map((o) => o.id)).toEqual([partial.id]);
    await expect(removeTimeOff(t.owner, t.business.id, full.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("valida fechas y horas", async () => {
    for (const bad of [
      { startDate: MONDAY, endDate: MONDAY, startTime: "10:00" },
      { startDate: TUESDAY, endDate: MONDAY },
      { startDate: MONDAY, endDate: MONDAY, startTime: "15:00", endTime: "14:00" },
      { startDate: MONDAY, endDate: MONDAY, startTime: "15:00", endTime: "15:00" },
      { startDate: "2030-02-30", endDate: "2030-03-01" },
      { startDate: MONDAY, endDate: addDaysToDate(MONDAY, 400) },
      { startDate: MONDAY, endDate: MONDAY, reason: "x".repeat(201) },
    ]) {
      await expect(addTimeOff(t.owner, t.business.id, t.professional.id, bad, ctx), JSON.stringify(bad)).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });
});

describe("Disponibilidad", () => {
  let t: Awaited<ReturnType<typeof barbershop>>;
  beforeAll(async () => {
    t = await barbershop();
    await replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: split }, ctx);
  });
  const q = (date: string) => ({ professionalId: t.professional.id, serviceId: t.service.id, date });

  it("calcula los horarios con la duración del servicio y la zona horaria del negocio", async () => {
    const a = await getAvailability(t.employee, t.business.id, q(MONDAY));
    expect(a.unavailableReason).toBeNull();
    expect(a.durationMinutes).toBe(30);
    expect(a.slots).toHaveLength(11 + 15);
    expect(a.slots[0]!.toISOString()).toBe(`${MONDAY}T15:00:00.000Z`); // 09:00 en Costa Rica
    expect(a.slots.at(-1)!.toISOString()).toBe(`${MONDAY}T23:30:00.000Z`); // 17:30

    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: "America/New_York" } }));
    const ny = await getAvailability(t.employee, t.business.id, q(MONDAY));
    expect(ny.slots[0]!.toISOString()).toBe(`${MONDAY}T14:00:00.000Z`); // 09:00 EST
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: "America/Costa_Rica" } }));
  });

  it("descuenta días libres e informa el motivo", async () => {
    const partial = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY, startTime: "10:00", endTime: "11:00" }, ctx);
    expect((await getAvailability(t.owner, t.business.id, q(MONDAY))).slots).toHaveLength(26 - 5);
    await removeTimeOff(t.owner, t.business.id, partial.id, ctx);

    const nextMonday = addDaysToDate(MONDAY, 7);
    const full = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: nextMonday, endDate: nextMonday }, ctx);
    expect(await getAvailability(t.owner, t.business.id, q(nextMonday))).toMatchObject({ slots: [], unavailableReason: "TIME_OFF" });
    await removeTimeOff(t.owner, t.business.id, full.id, ctx);
  });

  it("día sin turnos, fecha pasada, barbero o servicio inactivo: sin horarios", async () => {
    expect(await getAvailability(t.owner, t.business.id, q(TUESDAY))).toMatchObject({ slots: [], unavailableReason: "NO_SHIFTS" });
    expect(await getAvailability(t.owner, t.business.id, q(nextWeekday("2020-01-01", 1)))).toMatchObject({ slots: [], unavailableReason: null });

    await setProfessionalActive(t.owner, t.business.id, t.professional.id, { active: false }, ctx);
    expect(await getAvailability(t.owner, t.business.id, q(MONDAY))).toMatchObject({ slots: [], unavailableReason: "PROFESSIONAL_INACTIVE" });
    await setProfessionalActive(t.owner, t.business.id, t.professional.id, { active: true }, ctx);

    await setCatalogServiceActive(t.owner, t.business.id, t.service.id, { active: false }, ctx);
    expect(await getAvailability(t.owner, t.business.id, q(MONDAY))).toMatchObject({ slots: [], unavailableReason: "SERVICE_INACTIVE" });
    await setCatalogServiceActive(t.owner, t.business.id, t.service.id, { active: true }, ctx);
  });

  it("barbero o servicio inexistente o de otro negocio: NOT_FOUND; fecha inválida: VALIDATION", async () => {
    const other = await barbershop();
    await expect(getAvailability(t.owner, t.business.id, { ...q(MONDAY), serviceId: other.service.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getAvailability(t.owner, t.business.id, { ...q(MONDAY), professionalId: other.professional.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getAvailability(t.owner, t.business.id, { ...q(MONDAY), serviceId: randomUUID() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getAvailability(t.owner, t.business.id, q("2030-02-30"))).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("Permisos y aislamiento", () => {
  let t: Awaited<ReturnType<typeof barbershop>>;
  let other: Awaited<ReturnType<typeof barbershop>>;
  beforeAll(async () => {
    t = await barbershop();
    other = await barbershop();
  });

  it("el empleado consulta horario y disponibilidad pero no edita (FORBIDDEN)", async () => {
    await expect(getProfessionalSchedule(t.employee, t.business.id, t.professional.id)).resolves.toBeDefined();
    await expect(getAvailability(t.employee, t.business.id, { professionalId: t.professional.id, serviceId: t.service.id, date: MONDAY })).resolves.toBeDefined();
    await expect(replaceWeeklySchedule(t.employee, t.business.id, t.professional.id, { shifts: split }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(addTimeOff(t.employee, t.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const off = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY }, ctx);
    await expect(removeTimeOff(t.employee, t.business.id, off.id, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("otro negocio no ve ni edita horarios ni días libres ajenos (NOT_FOUND)", async () => {
    const off = await addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: TUESDAY, endDate: TUESDAY }, ctx);
    await expect(getProfessionalSchedule(other.owner, t.business.id, t.professional.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getProfessionalSchedule(other.owner, other.business.id, t.professional.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(replaceWeeklySchedule(other.owner, other.business.id, t.professional.id, { shifts: split }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addTimeOff(other.owner, other.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(removeTimeOff(other.owner, other.business.id, off.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getProfessionalSchedule(t.owner, t.business.id, t.professional.id)).timeOff.map((o) => o.id)).toContain(off.id);
  });

  it("con el módulo apagado todo responde NOT_FOUND", async () => {
    await withPlatform((tx) => tx.businessSettings.update({ where: { businessId: t.business.id }, data: { appointmentsEnabled: false } }));
    await expect(getProfessionalSchedule(t.owner, t.business.id, t.professional.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getAvailability(t.owner, t.business.id, { professionalId: t.professional.id, serviceId: t.service.id, date: MONDAY })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(replaceWeeklySchedule(t.owner, t.business.id, t.professional.id, { shifts: split }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addTimeOff(t.owner, t.business.id, t.professional.id, { startDate: MONDAY, endDate: MONDAY }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await withPlatform((tx) => tx.businessSettings.update({ where: { businessId: t.business.id }, data: { appointmentsEnabled: null } }));
  });
});

describe("Base de datos: CHECKs, FKs compuestas y RLS de las tablas nuevas", () => {
  it("los CHECK rechazan turnos y días libres inválidos aunque se salte la validación", async () => {
    const t = await barbershop();
    const row = { businessId: t.business.id, professionalId: t.professional.id };
    for (const data of [
      { ...row, weekday: 7, startMinute: 540, endMinute: 600 },
      { ...row, weekday: -1, startMinute: 540, endMinute: 600 },
      { ...row, weekday: 1, startMinute: 600, endMinute: 600 },
      { ...row, weekday: 1, startMinute: 543, endMinute: 600 },
      { ...row, weekday: 1, startMinute: 540, endMinute: 1445 },
    ]) {
      await expect(withTenant(t.business.id, (tx) => tx.professionalSchedule.create({ data })), JSON.stringify(data)).rejects.toThrow();
    }
    const at = new Date("2030-01-01T10:00:00Z");
    await expect(withTenant(t.business.id, (tx) => tx.professionalTimeOff.create({ data: { ...row, startsAt: at, endsAt: at } }))).rejects.toThrow();
  });

  it("la FK compuesta impide colgar un turno de un barbero de otro negocio", async () => {
    const a = await barbershop();
    const b = await barbershop();
    await expect(
      withPlatform((tx) => tx.professionalSchedule.create({ data: { businessId: a.business.id, professionalId: b.professional.id, weekday: 1, startMinute: 540, endMinute: 600 } })),
    ).rejects.toThrow();
  });

  it("RLS: sin contexto no se ve nada; con contexto solo lo propio; no se escribe en otro negocio", async () => {
    const a = await createTestBusiness({ category: "BARBERSHOP" });
    const b = await createTestBusiness({ category: "BARBERSHOP" });
    const [pa, pb] = await withPlatform(async (tx) => [
      await tx.professional.create({ data: { businessId: a.id, name: "A" } }),
      await tx.professional.create({ data: { businessId: b.id, name: "B" } }),
    ]);
    await withPlatform(async (tx) => {
      for (const p of [pa!, pb!]) {
        await tx.professionalSchedule.create({ data: { businessId: p.businessId, professionalId: p.id, weekday: 1, startMinute: 540, endMinute: 600 } });
        await tx.professionalTimeOff.create({ data: { businessId: p.businessId, professionalId: p.id, startsAt: new Date("2030-01-01T00:00:00Z"), endsAt: new Date("2030-01-02T00:00:00Z") } });
      }
    });

    expect(await prismaBase().professionalSchedule.count()).toBe(0);
    expect(await prismaBase().professionalTimeOff.count()).toBe(0);

    const seen = await withTenant(a.id, async (tx) => ({
      schedules: await tx.professionalSchedule.findMany({ select: { businessId: true } }),
      timeOff: await tx.professionalTimeOff.findMany({ select: { businessId: true } }),
    }));
    expect(seen.schedules.map((x) => x.businessId)).toEqual([a.id]);
    expect(seen.timeOff.map((x) => x.businessId)).toEqual([a.id]);

    await expect(
      withTenant(a.id, (tx) => tx.professionalSchedule.create({ data: { businessId: b.id, professionalId: pb!.id, weekday: 2, startMinute: 540, endMinute: 600 } })),
    ).rejects.toThrow();
    await expect(
      withTenant(a.id, (tx) => tx.professionalTimeOff.create({ data: { businessId: b.id, professionalId: pb!.id, startsAt: new Date("2030-02-01T00:00:00Z"), endsAt: new Date("2030-02-02T00:00:00Z") } })),
    ).rejects.toThrow();
    const removed = await withTenant(a.id, (tx) => tx.professionalTimeOff.deleteMany({ where: { businessId: b.id } }));
    expect(removed.count).toBe(0);
  });
});
