import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { cancelAppointment, createAppointment, findSlots, getAgendaDay, getAppointment, rescheduleAppointment } from "@/server/modules/barbershop/agenda-service";
import { cancelAppointmentSeries, previewAppointmentSeries } from "@/server/modules/barbershop/series-service";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { addTimeOff, replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, utcToZoned, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { setBookingLink } from "@/server/modules/barbershop/booking-link";
import { createPublicBooking } from "@/server/modules/barbershop/public-booking";
import { cedula, createTenantWithStaff, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number) => zonedTimeToUtc(date, h * 60, TZ);

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ, country: "CR" } }));
  const pro = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, pro.id, { shifts: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" })) }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  return { ...t, pro, corte };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const input = (t: Setup, h: number, extra: Record<string, unknown> = {}) => ({ professionalId: t.pro.id, serviceId: t.corte.id, startsAt: at(day(1), h).toISOString(), guestName: "Pedro Fijo", guestPhone: "+50688881234", confirmed: "on", ...extra });
const biweekly = { repeatWeeks: "2", repeatMonths: "12" };
const ofSeries = (t: Setup, seriesId: string) => withTenant(t.business.id, (tx) => tx.appointment.findMany({ where: { seriesId }, orderBy: { startsAt: "asc" } }));

describe("citas recurrentes", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup();
  });

  it("crea todas las citas del año a la misma hora, con historial, y ocupan el horario", async () => {
    const first = await createAppointment(t.owner, t.business.id, input(t, 9, biweekly), ctx);
    const all = await ofSeries(t, first.seriesId!);
    expect(all.length).toBeGreaterThanOrEqual(26);
    expect(all[0]!.id).toBe(first.id);
    expect(all.every((a) => a.status === "CONFIRMED" && utcToZoned(a.startsAt, TZ).minute === 540 && a.guestName === "Pedro Fijo")).toBe(true);
    expect(all[1]!.startsAt.getTime() - all[0]!.startsAt.getTime()).toBe(14 * 86_400_000);
    const events = await withTenant(t.business.id, (tx) => tx.appointmentEvent.count({ where: { type: "CREATED", appointment: { seriesId: first.seriesId! } } }));
    expect(events).toBe(all.length);
    await expect(createAppointment(t.owner, t.business.id, { ...input(t, 9), startsAt: at(day(15), 9).toISOString() }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    const agenda = await getAgendaDay(t.owner, t.business.id, { date: day(15) });
    expect(agenda.appointments[0]).toMatchObject({ recurring: true });
  });

  it("la vista previa informa lo que se omite; guardar sin haberlo visto da CONFLICT y no crea nada", async () => {
    await createAppointment(t.owner, t.business.id, { ...input(t, 11), startsAt: at(day(8), 11).toISOString() }, ctx);
    await addTimeOff(t.owner, t.business.id, t.pro.id, { startDate: day(15), endDate: day(15) }, ctx);
    const rule = { repeatWeeks: "1", repeatMonths: "1" };
    const p = await previewAppointmentSeries(t.owner, t.business.id, { ...input(t, 11), ...rule });
    expect(p.skipped).toEqual([{ date: day(8), reason: "BUSY" }, { date: day(15), reason: "OFF" }]);
    const before = await withTenant(t.business.id, (tx) => tx.appointment.count());
    await expect(createAppointment(t.owner, t.business.id, input(t, 11, rule), ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await withTenant(t.business.id, (tx) => tx.appointment.count())).toBe(before);
    const first = await createAppointment(t.owner, t.business.id, input(t, 11, { ...rule, seriesSkipped: p.skipped.map((s) => s.date).join(",") }), ctx);
    expect(await ofSeries(t, first.seriesId!)).toHaveLength(p.count);
  });

  it("cancelar esta y las siguientes no toca las anteriores ni lo ya cancelado", async () => {
    const first = await createAppointment(t.owner, t.business.id, input(t, 13, { repeatWeeks: "4", repeatMonths: "6" }), ctx);
    const all = await ofSeries(t, first.seriesId!);
    await cancelAppointment(t.owner, t.business.id, all[3]!.id, {}, ctx);
    const r = await cancelAppointmentSeries(t.owner, t.business.id, all[2]!.id, { reason: "Se mudó" }, ctx);
    expect(r.cancelled).toBe(all.length - 3);
    const after = await ofSeries(t, first.seriesId!);
    expect(after.map((a) => a.status)).toEqual(all.map((_, i) => (i < 2 ? "CONFIRMED" : "CANCELLED")));
    expect(after[3]!.cancelReason).toBeNull();
    await expect(cancelAppointmentSeries(t.owner, t.business.id, all[2]!.id, {}, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("una cita lejana de la serie se mueve sola, sin cambiar las demás", async () => {
    const t = await setup();
    const first = await createAppointment(t.owner, t.business.id, input(t, 15, biweekly), ctx);
    const all = await ofSeries(t, first.seriesId!);
    const far = all[15]!;
    const date = addDaysToDate(utcToZoned(far.startsAt, TZ).date, 1);
    const slots = await findSlots(t.owner, t.business.id, { serviceId: t.corte.id, date, excludeAppointmentId: far.id });
    expect(slots.options[0]!.slots.length).toBeGreaterThan(0);
    const moved = await rescheduleAppointment(t.owner, t.business.id, far.id, { professionalId: t.pro.id, serviceId: t.corte.id, startsAt: at(date, 16).toISOString() }, ctx);
    expect(moved.seriesId).toBe(first.seriesId);
    expect((await ofSeries(t, first.seriesId!)).filter((a) => utcToZoned(a.startsAt, TZ).minute !== 900)).toHaveLength(1);
    expect((await getAppointment(t.owner, t.business.id, far.id)).series).toMatchObject({ everyWeeks: 2 });
  });

  it("la primera cita sigue limitada a 60 días y se rechazan repeticiones fuera de la lista", async () => {
    await expect(createAppointment(t.owner, t.business.id, { ...input(t, 9, biweekly), startsAt: at(day(70), 9).toISOString() }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createAppointment(t.owner, t.business.id, input(t, 17, { repeatWeeks: "2", repeatMonths: "24" }), ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createAppointment(t.owner, t.business.id, input(t, 17, { repeatWeeks: "2" }), ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("las citas fijas no gastan el cupo de reservas en línea del cliente", async () => {
    const link = await setBookingLink(t.owner, t.business.id, { mode: "enable" }, ctx);
    const token = link.url!.split("/").at(-1)!;
    const r = await createPublicBooking(token, { professionalId: t.pro.id, serviceId: t.corte.id, startsAt: at(day(2), 10).toISOString(), name: "Pedro Fijo", cedula: cedula(), email: `fijo-${cedula()}@test.local`, phone: "8888-1234", acceptTerms: "on" }, { ...ctx, ip: "series-cupo" });
    expect(r.serviceName).toBe("Corte");
  });

  it("otro negocio no puede ver ni cancelar la serie, y sin contexto RLS no se lee nada", async () => {
    const other = await setup();
    const [mine] = await withTenant(t.business.id, (tx) => tx.appointment.findMany({ where: { seriesId: { not: null }, status: "CONFIRMED" }, take: 1 }));
    await expect(cancelAppointmentSeries(other.owner, other.business.id, mine!.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(cancelAppointmentSeries(other.owner, t.business.id, mine!.id, {}, ctx)).rejects.toMatchObject({ code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/) });
    expect(await withTenant(other.business.id, (tx) => tx.appointmentSeries.count())).toBe(0);
    expect(await prismaBase().appointmentSeries.count()).toBe(0);
  });
});
