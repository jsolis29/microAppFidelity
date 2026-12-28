import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BusinessCategory } from "@/generated/prisma/enums";
import type { CustomerActor } from "@/server/auth/rbac";
import { resolveCustomerActor } from "@/server/auth/session-store";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { createAppointment, getAgendaDay } from "@/server/modules/barbershop/agenda-service";
import { getBookingLink, setBookingLink } from "@/server/modules/barbershop/booking-link";
import { createPublicBooking, findPublicSlots, getPublicBooking, MAX_ONLINE_APPOINTMENTS_PER_HOUR, MAX_ONLINE_APPOINTMENTS_PER_PHONE } from "@/server/modules/barbershop/public-booking";
import { addTimeOff, replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { createCatalogService, createProfessional, setCatalogServiceActive, setProfessionalActive } from "@/server/modules/barbershop/service";
import { getPublicBusinessBySlug } from "@/server/modules/businesses/service";
import { joinProgram, listMyCards } from "@/server/modules/cards/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number, m = 0) => zonedTimeToUtc(date, h * 60 + m, TZ).toISOString();
/** IP propia por llamada: los límites por IP se prueban aparte. */
const web = () => ({ ip: `book-${key().slice(2, 12)}`, userAgent: "vitest" });
const phone = () => `8${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
const tokenOf = (url: string | null) => url!.split("/agendar/")[1]!;

async function setup(category: BusinessCategory, name: string) {
  const t = await createTenantWithStaff({ category, name });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ, country: "CR", currency: "CRC" } }));
  const pro = await createProfessional(t.owner, t.business.id, { name: `Pro ${name}` }, ctx);
  await replaceWeeklySchedule(t.owner, t.business.id, pro.id, { shifts: ALL_WEEK }, ctx);
  const service = await createCatalogService(t.owner, t.business.id, { name: `Servicio ${name}`, durationMinutes: "30", price: "7500" }, ctx);
  const token = tokenOf((await setBookingLink(t.owner, t.business.id, { mode: "enable" }, ctx)).url);
  return { ...t, pro, service, token };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const email = () => `book-${key().slice(2, 14)}@test.local`;
const form = (t: Setup, startsAt: string, extra: Record<string, unknown> = {}) => ({
  professionalId: t.pro.id, serviceId: t.service.id, startsAt, name: "Pedro", cedula: cedula(), email: email(), phone: phone(), acceptTerms: "on", ...extra,
});
const appointments = (t: Setup) => withTenant(t.business.id, (tx) => tx.appointment.findMany({ where: { businessId: t.business.id } }));

describe("aislamiento: el enlace de un negocio nunca muestra ni toca otro", () => {
  let uno: Setup;
  let dos: Setup;
  beforeAll(async () => {
    uno = await setup("BARBERSHOP", "Uno");
    dos = await setup("BEAUTY_SALON", "Dos");
  });

  it("cada enlace muestra solo su negocio, su gente y sus servicios", async () => {
    expect(uno.token).not.toBe(dos.token);
    const page = await getPublicBooking(uno.token);
    expect(page?.business.name).toBe("Uno");
    expect(page?.professionals.map((p) => p.id)).toEqual([uno.pro.id]);
    expect(page?.services.map((s) => s.id)).toEqual([uno.service.id]);
    const json = JSON.stringify(page);
    for (const secret of [dos.business.id, dos.business.slug, dos.token, dos.pro.id, dos.service.id, "Dos"]) expect(json).not.toContain(secret);
  });

  it("con el enlace del negocio 1 no se ven horarios del 2, aunque se conozcan sus identificadores", async () => {
    const date = day(3);
    await expect(findPublicSlots(uno.token, { serviceId: dos.service.id, date }, web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(findPublicSlots(uno.token, { serviceId: uno.service.id, date, professionalId: dos.pro.id }, web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    const own = await findPublicSlots(uno.token, { serviceId: uno.service.id, date }, web());
    expect(own.options.map((o) => o.professionalId)).toEqual([uno.pro.id]);
  });

  it("ni se puede agendar en el 2, ni mezclar, ni elegir el negocio desde el formulario", async () => {
    const startsAt = at(day(3), 10);
    await expect(createPublicBooking(uno.token, form(dos, startsAt), web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createPublicBooking(uno.token, form(uno, startsAt, { serviceId: dos.service.id }), web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createPublicBooking(uno.token, form(uno, startsAt, { professionalId: dos.pro.id }), web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await createPublicBooking(uno.token, form(uno, startsAt, { businessId: dos.business.id, slug: dos.business.slug }), web());
    expect(await appointments(dos)).toHaveLength(0);
    expect(await appointments(uno)).toHaveLength(1);
  });

  it("un cliente con sesión del negocio 1 no encuentra el enlace del 2; su identidad es global, su perfil por negocio", async () => {
    const program = await createActiveProgram(uno.owner, uno.business.id);
    const tel = phone();
    const anaEmail = `a-${key().slice(2, 12)}@test.local`;
    const anaCedula = cedula();
    const joined = await joinProgram(uno.business.slug, program.id, { cedula: anaCedula, name: "Ana", email: anaEmail, phone: tel, acceptTerms: true }, web(), null);
    if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
    const ana = (await resolveCustomerActor(joined.session.token)) as CustomerActor;

    // "Mis tarjetas" y la página pública no revelan ningún enlace para agendar, ni el propio.
    const visible = JSON.stringify([await listMyCards(ana), await getPublicBusinessBySlug(uno.business.slug), await getPublicBusinessBySlug(dos.business.slug)]);
    for (const s of [uno.token, dos.token, "bookingToken", "agendar"]) expect(visible).not.toContain(s);

    // En su negocio, con su correo, la cita queda en el mismo perfil del alta por QR: no se duplica.
    const unoProfile = await withTenant(uno.business.id, (tx) => tx.customerBusinessProfile.findFirstOrThrow({ where: { customerId: ana.customerId } }));
    await createPublicBooking(uno.token, form(uno, at(day(4), 10), { name: "Ana", email: anaEmail, phone: tel }), web(), ana);
    expect((await appointments(uno)).filter((a) => a.profileId === unoProfile.id)).toHaveLength(1);
    expect(await withTenant(uno.business.id, (tx) => tx.customerBusinessProfile.count({ where: { customerId: ana.customerId } }))).toBe(1);

    // Con el enlace del 2 se crea su perfil en ESE negocio, aparte del perfil del 1 (misma cédula, otro registro).
    await createPublicBooking(dos.token, form(dos, at(day(4), 10), { name: "Ana", email: anaEmail, phone: tel, cedula: anaCedula }), web(), ana);
    const dosProfiles = await withTenant(dos.business.id, (tx) => tx.customerBusinessProfile.findMany());
    expect(dosProfiles).toHaveLength(1);
    expect(dosProfiles[0]!.id).not.toBe(unoProfile.id);
    expect(dosProfiles[0]!.cedula).toBe(anaCedula);
    expect((await appointments(dos)).every((a) => a.profileId === dosProfiles[0]!.id)).toBe(true);
  });

  it("el personal de un negocio no ve ni cambia el enlace del otro", async () => {
    await expect(getBookingLink(uno.owner, dos.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setBookingLink(uno.owner, dos.business.id, { mode: "rotate" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getBookingLink(dos.owner, dos.business.id)).url).toContain(dos.token);
  });

  it("la base impide repetir un código o guardar uno adivinable", async () => {
    const set = (bookingToken: string) => withTenant(dos.business.id, (tx) => tx.businessSettings.update({ where: { businessId: dos.business.id }, data: { bookingToken } }));
    await expect(set(uno.token)).rejects.toThrow();
    await expect(set("negocio-dos")).rejects.toThrow();
  });
});

describe("enlace: quién lo tiene y cuándo funciona", () => {
  it.each(["BARBERSHOP", "BEAUTY_SALON", "CAR_WASH"] as const)("%s puede crear su enlace", async (category) => {
    const t = await setup(category, "Cat");
    expect((await getPublicBooking(t.token))?.business.category).toBe(category);
  });

  it("otra categoría no tiene enlace; si el negocio cambia de categoría, deja de servir", async () => {
    const cafe = await createTenantWithStaff({ category: "CAFE" });
    await expect(setBookingLink(cafe.owner, cafe.business.id, { mode: "enable" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const t = await setup("CAR_WASH", "Cambia");
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { category: "CAFE" } }));
    expect(await getPublicBooking(t.token)).toBeNull();
  });

  it("empieza desactivado; un empleado lo ve pero no lo cambia; cambiarlo o desactivarlo invalida el anterior", async () => {
    const t = await createTenantWithStaff({ category: "BARBERSHOP" });
    const id = t.business.id;
    expect(await getBookingLink(t.owner, id)).toEqual({ url: null, canManage: true });
    await expect(setBookingLink(t.employee, id, { mode: "enable" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const first = (await setBookingLink(t.owner, id, { mode: "enable" }, ctx)).url;
    expect((await setBookingLink(t.owner, id, { mode: "enable" }, ctx)).url).toBe(first); // doble clic
    expect(await getBookingLink(t.employee, id)).toEqual({ url: first, canManage: false });
    const second = (await setBookingLink(t.owner, id, { mode: "rotate" }, ctx)).url;
    expect(second).not.toBe(first);
    expect(await getPublicBooking(tokenOf(first))).toBeNull();
    expect(await getPublicBooking(tokenOf(second))).not.toBeNull();
    await setBookingLink(t.owner, id, { mode: "disable" }, ctx);
    expect(await getPublicBooking(tokenOf(second))).toBeNull();
    const audits = JSON.stringify(await withTenant(id, (tx) => tx.auditLog.findMany({ where: { action: "business.booking_link" } })));
    expect(audits).not.toContain(tokenOf(first));
    expect(audits).not.toContain(tokenOf(second));
  });

  it("no sirve con el negocio suspendido, la suscripción vencida o un código inventado", async () => {
    const t = await setup("BARBERSHOP", "Estado");
    const set = (data: object) => withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data }));
    const dead = async () => {
      expect(await getPublicBooking(t.token)).toBeNull();
      await expect(findPublicSlots(t.token, { serviceId: t.service.id, date: day(2) }, web())).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(createPublicBooking(t.token, form(t, at(day(2), 10)), web())).rejects.toMatchObject({ code: "NOT_FOUND" });
    };
    await set({ status: "SUSPENDED" });
    await dead();
    await set({ status: "ACTIVE", paidUntil: new Date(Date.now() - 1000), trialEndsAt: null });
    await dead();
    for (const bad of ["", t.business.slug, t.business.id, "A".repeat(32), "null"]) expect(await getPublicBooking(bad)).toBeNull();
  });
});

describe("agendar desde el enlace", () => {
  let t: Setup;
  beforeAll(async () => {
    t = await setup("CAR_WASH", "Reserva");
  });

  it("crea la cita por confirmar y el perfil del cliente (cédula + correo), con auditoría sin datos personales", async () => {
    const tel = phone();
    const ced = cedula();
    await createPublicBooking(t.token, form(t, at(day(2), 10), { name: "  Pedro  ", cedula: ced, phone: `${tel.slice(0, 4)}-${tel.slice(4)}` }), web());
    const agenda = await getAgendaDay(t.owner, t.business.id, { date: day(2) });
    // La cita queda ligada a un perfil (ya no es invitado): se muestra el nombre y el teléfono tal como los escribió.
    expect(agenda.appointments).toMatchObject([{ status: "PENDING", bookedOnline: true, customerName: "Pedro", customerPhone: `${tel.slice(0, 4)}-${tel.slice(4)}`, serviceName: "Servicio Reserva", priceCents: 750_000 }]);
    const id = agenda.appointments[0]!.id;
    const { events, audits, profile } = await withTenant(t.business.id, async (tx) => ({
      events: await tx.appointmentEvent.findMany({ where: { appointmentId: id } }),
      audits: await tx.auditLog.findMany({ where: { entityId: id } }),
      profile: await tx.customerBusinessProfile.findFirstOrThrow({ where: { cedula: ced }, include: { customer: true } }),
    }));
    // Cédula normalizada a dígitos y teléfono en E.164 guardados en el perfil; identidad global por correo.
    expect(profile).toMatchObject({ cedula: ced, phoneE164: `+506${tel}` });
    expect(events).toMatchObject([{ type: "CREATED", actorId: null, data: { online: true } }]);
    expect(audits).toMatchObject([{ action: "appointment.created", actorType: "SYSTEM" }]);
    expect(JSON.stringify(audits)).not.toContain(tel);
  });

  it("valida nombre, cédula, correo, teléfono, términos y horario", async () => {
    const ok = at(day(2), 12);
    for (const bad of [{ name: " " }, { cedula: undefined }, { cedula: "123" }, { cedula: "0123456789" }, { email: undefined }, { email: "no-es-correo" }, { phone: "" }, { phone: "123" }, { acceptTerms: undefined }, { startsAt: at(day(2), 3) }, { startsAt: at(day(-1), 10) }, { startsAt: at(day(90), 10) }]) {
      await expect(createPublicBooking(t.token, form(t, ok, bad), web())).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });

  it("no ofrece lo inactivo ni explica por qué falta un horario", async () => {
    const x = await setup("BARBERSHOP", "Inactivo");
    await addTimeOff(x.owner, x.business.id, x.pro.id, { startDate: day(5), endDate: day(5), reason: "Cita médica" }, ctx);
    const off = await findPublicSlots(x.token, { serviceId: x.service.id, date: day(5) }, web());
    expect(off.options).toMatchObject([{ slots: [], unavailableReason: null }]);
    expect(JSON.stringify(off)).not.toContain("médica");
    await setProfessionalActive(x.owner, x.business.id, x.pro.id, { active: false }, ctx);
    await setCatalogServiceActive(x.owner, x.business.id, x.service.id, { active: false }, ctx);
    expect(await getPublicBooking(x.token)).toMatchObject({ professionals: [], services: [] });
    await expect(createPublicBooking(x.token, form(x, at(day(6), 10)), web())).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("5 clientes a la vez por el mismo horario: solo uno lo obtiene, y deja de ofrecerse", async () => {
    const startsAt = at(day(7), 9);
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => createPublicBooking(t.token, form(t, startsAt), web())));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "CONFLICT" });
    const slots = await findPublicSlots(t.token, { serviceId: t.service.id, date: day(7) }, web());
    expect(slots.options[0]!.slots.map((s) => s.toISOString())).not.toContain(startsAt);
    await expect(createAppointment(t.owner, t.business.id, { professionalId: t.pro.id, serviceId: t.service.id, startsAt, guestName: "X" }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("limita las citas próximas por teléfono y los intentos por IP", async () => {
    const tel = phone();
    for (let i = 0; i < MAX_ONLINE_APPOINTMENTS_PER_PHONE; i++) await createPublicBooking(t.token, form(t, at(day(10 + i), 10), { phone: tel }), web());
    await expect(createPublicBooking(t.token, form(t, at(day(20), 10), { phone: `+506 ${tel}` }), web())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const same = web();
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push(await createPublicBooking(t.token, form(t, at(day(21), 3)), same).then(() => "OK", (e) => e.code));
    expect(tries.slice(0, 10)).toEqual(Array(10).fill("VALIDATION"));
    expect(tries[10]).toBe("RATE_LIMITED");
  });

  it("limita cuántas citas en línea recibe un negocio por hora, aunque cambien la conexión y el teléfono", async () => {
    const flooded = await setup("CAR_WASH", "Lleno");
    const book = (i: number) => createPublicBooking(flooded.token, form(flooded, at(day(2 + Math.floor(i / 20)), 8 + Math.floor((i % 20) / 2), (i % 2) * 30)), web());
    for (let i = 0; i < MAX_ONLINE_APPOINTMENTS_PER_HOUR; i++) await book(i);
    await expect(book(MAX_ONLINE_APPOINTMENTS_PER_HOUR)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await createPublicBooking(t.token, form(t, at(day(25), 10)), web()); // los demás negocios siguen recibiendo
  }, 30_000);
});

describe("agendar: identidad por cédula y correo", () => {
  it("liga al cliente por correo y guarda la cédula; a quien vuelve con el mismo correo no lo duplica ni le pisa los datos", async () => {
    const biz = await setup("BARBERSHOP", "Identidad");
    const mail = email();
    const ced = cedula();
    await createPublicBooking(biz.token, form(biz, at(day(2), 9), { email: mail, cedula: ced, name: "Luis" }), web());
    const profiles = await withTenant(biz.business.id, (tx) => tx.customerBusinessProfile.findMany({ include: { customer: true } }));
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ displayName: "Luis", cedula: ced });
    expect(profiles[0]!.customer.email).toBe(mail);

    // Vuelve con el mismo correo (sin sesión): se reutiliza su perfil; desde el enlace no se sobrescriben su nombre ni su cédula.
    await createPublicBooking(biz.token, form(biz, at(day(3), 9), { email: mail, cedula: cedula(), name: "Nombre Falso" }), web());
    const after = await withTenant(biz.business.id, (tx) => tx.customerBusinessProfile.findMany());
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ displayName: "Luis", cedula: ced });
    expect((await appointments(biz)).filter((a) => a.profileId === after[0]!.id)).toHaveLength(2);
  });

  it("una cédula ya registrada no se rechaza: reutiliza el perfil, actualiza sus datos y mueve el correo si está libre", async () => {
    const biz = await setup("BARBERSHOP", "ReusaCedula");
    const ced = cedula();
    const mail1 = email();
    await createPublicBooking(biz.token, form(biz, at(day(2), 9), { email: mail1, cedula: ced, name: "Luis", phone: "8888-1111" }), web());
    // Otra persona con la MISMA cédula (correo nuevo, libre) reserva: es el mismo cliente. Se reutiliza su perfil, se
    // actualizan nombre y teléfono, y se mueve el correo de la cuenta al nuevo.
    const mail2 = email();
    await createPublicBooking(biz.token, form(biz, at(day(2), 11), { email: mail2, cedula: ced, name: "Luis Actualizado", phone: "8888-2222" }), web());
    const profiles = await withTenant(biz.business.id, (tx) => tx.customerBusinessProfile.findMany({ include: { customer: true } }));
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ displayName: "Luis Actualizado", cedula: ced, phoneE164: "+50688882222" });
    expect(profiles[0]!.customer.email).toBe(mail2);
    // Ambas citas quedaron ligadas al mismo perfil; el correo anterior ya no tiene cuenta.
    expect((await appointments(biz)).filter((a) => a.profileId === profiles[0]!.id)).toHaveLength(2);
    expect(await withPlatform((tx) => tx.customer.findUnique({ where: { email: mail1 } }))).toBeNull();
  });

  it("si el correo nuevo ya es de otra cuenta, reutiliza el perfil por cédula pero conserva el correo de la cuenta", async () => {
    const biz = await setup("BARBERSHOP", "CorreoOcupado");
    const ced = cedula();
    const mailOwner = email();
    await createPublicBooking(biz.token, form(biz, at(day(2), 9), { email: mailOwner, cedula: ced, name: "Dueña", phone: "8888-3333" }), web());
    // Ya existe otra cuenta con otro correo (p. ej. de otro negocio): no se puede mover el correo sin fusionar cuentas.
    const mailTaken = email();
    await withPlatform((tx) => tx.customer.create({ data: { email: mailTaken } }));
    await createPublicBooking(biz.token, form(biz, at(day(2), 11), { email: mailTaken, cedula: ced, name: "Nuevo Nombre", phone: "8888-4444" }), web());
    const profiles = await withTenant(biz.business.id, (tx) => tx.customerBusinessProfile.findMany({ include: { customer: true } }));
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ displayName: "Nuevo Nombre", cedula: ced, phoneE164: "+50688884444" });
    expect(profiles[0]!.customer.email).toBe(mailOwner);
  });
});
