import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { createAppointment, registerWalkIn, searchAgendaCustomers } from "@/server/modules/barbershop/agenda-service";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { anonymizeCustomer } from "@/server/modules/cards/service";
import { cedula, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ);
const email = () => `local-${key().slice(2, 12)}@test.local`;

async function setup() {
  const t = await createTenantWithStaff({ category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } }));
  const carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: ALL_WEEK }, ctx);
  const corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
  return { ...t, carlos, corte };
}

const profileOf = (businessId: string, id: string) => withTenant(businessId, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id } }));

describe("Guardar como cliente al agendar (registro en el local)", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await setup();
  });

  it("la cita queda con un cliente nuevo del negocio, con cédula, términos aceptados en persona y auditado", async () => {
    const mail = email();
    const ced = cedula();
    const appt = await createAppointment(
      t.employee,
      t.business.id,
      { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(2), 9).toISOString(), guestName: "Lucía Rojas", guestCedula: ced, guestPhone: "8888-1234", newCustomer: "on", guestEmail: ` ${mail.toUpperCase()} `, termsAccepted: "on" },
      ctx,
    );
    expect(appt.profileId).toBeTruthy();
    expect(appt).toMatchObject({ guestName: null, guestPhone: null });
    const p = await profileOf(t.business.id, appt.profileId!);
    expect(p).toMatchObject({ displayName: "Lucía Rojas", cedula: ced, phone: "8888-1234", marketingOptIn: false });
    expect(p.termsAcceptedAt).toBeInstanceOf(Date);
    const customer = await withPlatform((tx) => tx.customer.findUniqueOrThrow({ where: { id: p.customerId } }));
    expect(customer.email).toBe(mail);
    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: p.id, action: "customer.registered_in_person" } }));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(t.employee.userId);

    // Ya se encuentra para las próximas citas.
    const hits = await searchAgendaCustomers(t.employee, t.business.id, { q: "Lucía" });
    expect(hits.map((h) => h.id)).toContain(p.id);
  });

  it("si el correo ya es cliente del negocio, usa su perfil sin cambiar su nombre ni su cédula", async () => {
    const mail = email();
    const ced = cedula();
    const first = await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(2), 10).toISOString(), guestName: "Pedro Mora", guestCedula: ced, newCustomer: "on", guestEmail: mail, termsAccepted: "on" }, ctx);
    const again = await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(2), 11).toISOString(), guestName: "Otro Nombre", guestCedula: cedula(), newCustomer: "on", guestEmail: mail, termsAccepted: "on" }, ctx);
    expect(again.profileId).toBe(first.profileId);
    expect(await profileOf(t.business.id, first.profileId!)).toMatchObject({ displayName: "Pedro Mora", cedula: ced });
  });

  it("pide cédula, correo y la aceptación de los términos; sin la casilla sigue siendo invitado", async () => {
    const base = { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(3), 9).toISOString(), guestName: "Ana Solís", newCustomer: "on", guestCedula: cedula() };
    await expect(createAppointment(t.owner, t.business.id, { ...base, guestCedula: undefined, guestEmail: email(), termsAccepted: "on" }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { guestCedula: expect.any(Array) } });
    await expect(createAppointment(t.owner, t.business.id, { ...base, termsAccepted: "on" }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { guestEmail: expect.any(Array) } });
    await expect(createAppointment(t.owner, t.business.id, { ...base, guestEmail: email() }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { termsAccepted: expect.any(Array) } });
    await expect(createAppointment(t.owner, t.business.id, { ...base, guestEmail: "no-es-correo", termsAccepted: "on" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });

    const guest = await createAppointment(t.owner, t.business.id, { ...base, newCustomer: undefined, guestEmail: email() }, ctx);
    expect(guest).toMatchObject({ profileId: null, guestName: "Ana Solís" });
  });

  it("si la cita falla (horario ocupado), el cliente tampoco queda guardado", async () => {
    const mail = email();
    const startsAt = at(day(4), 9).toISOString();
    await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt, guestName: "Primero" }, ctx);
    await expect(
      createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt, guestName: "Rosa", guestCedula: cedula(), newCustomer: "on", guestEmail: mail, termsAccepted: "on" }, ctx),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await withPlatform((tx) => tx.customer.findUnique({ where: { email: mail } }))).toBeNull();
  });

  it("un cliente que pidió eliminar sus datos no se vuelve a registrar", async () => {
    const mail = email();
    const a = await createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(5), 9).toISOString(), guestName: "Mario", guestCedula: cedula(), newCustomer: "on", guestEmail: mail, termsAccepted: "on" }, ctx);
    await anonymizeCustomer(t.owner, t.business.id, a.profileId!, ctx);
    await expect(
      createAppointment(t.owner, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, startsAt: at(day(5), 10).toISOString(), guestName: "Mario", guestCedula: cedula(), newCustomer: "on", guestEmail: mail, termsAccepted: "on" }, ctx),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("también en una visita sin cita", async () => {
    const w = await registerWalkIn(t.employee, t.business.id, { professionalId: t.carlos.id, serviceId: t.corte.id, guestName: "Valeria", guestCedula: cedula(), newCustomer: "on", guestEmail: email(), termsAccepted: "on" }, ctx, at(day(6), 10, 2));
    expect(w.profileId).toBeTruthy();
    expect((await profileOf(t.business.id, w.profileId!)).displayName).toBe("Valeria");
  });
});
