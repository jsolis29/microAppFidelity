import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { cardWhatsAppLink, getPublicCardByCode, joinProgram } from "@/server/modules/cards/service";
import { issueCardForProfile, registerAndIssueByCedula } from "@/server/modules/loyalty/service";
import { addProfileContactExclusion } from "@/server/modules/messaging/exclusions";
import { getUpcomingAppointments } from "@/server/modules/barbershop/visits";
import { createAppointment } from "@/server/modules/barbershop/agenda-service";
import { createCatalogService, createProfessional } from "@/server/modules/barbershop/service";
import { replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const email = () => `tarjeta-${key().slice(2, 12)}@test.local`;

describe("ficha del cliente: vista pública de tarjeta, WhatsApp y nueva tarjeta", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let program: Awaited<ReturnType<typeof createActiveProgram>>;
  let card: Awaited<ReturnType<typeof registerAndIssueByCedula>>;

  beforeAll(async () => {
    t = await createTenantWithStaff({ category: "CAFE" });
    program = await createActiveProgram(t.owner, t.business.id);
    card = await registerAndIssueByCedula(
      t.employee,
      t.business.id,
      { programId: program.id, cedula: cedula(), name: "Vero Cliente", email: email(), phone: "+50688887777", acceptTerms: true },
      ctx,
    );
  });

  it("la vista pública por código muestra marca, programa y avance, sin datos personales", async () => {
    // Acepta el código en minúsculas (se normaliza).
    const view = await getPublicCardByCode(card.publicCode.toLowerCase());
    expect(view).not.toBeNull();
    expect(view).toMatchObject({
      publicCode: card.publicCode,
      stampCount: 0,
      rewardAvailable: false,
      business: { name: t.business.name, slug: t.business.slug },
      program: { name: program.name, stampsRequired: program.stampsRequired },
    });
    // No se expone nada del cliente (ni nombre, correo, cédula o teléfono).
    expect(JSON.stringify(view)).not.toContain("Vero");
    expect(JSON.stringify(view)).not.toContain("8888");
  });

  it("devuelve null para un código inexistente y para una tarjeta revocada", async () => {
    expect(await getPublicCardByCode("NOEXISTE")).toBeNull();
    expect(await getPublicCardByCode("")).toBeNull();
    const revoked = await registerAndIssueByCedula(
      t.employee,
      t.business.id,
      { programId: program.id, cedula: cedula(), name: "Revocada", email: email(), acceptTerms: true },
      ctx,
    );
    await withTenant(t.business.id, (tx) => tx.loyaltyCard.update({ where: { id: revoked.id }, data: { status: "REVOKED" } }));
    expect(await getPublicCardByCode(revoked.publicCode)).toBeNull();
  });

  it("“Enviar por WhatsApp” arma un enlace de wa.me con el teléfono y el enlace permanente /t/<código>", async () => {
    const { url } = await cardWhatsAppLink(t.owner, t.business.id, card.id);
    expect(url.startsWith("https://wa.me/")).toBe(true);
    expect(decodeURIComponent(url)).toContain(`/t/${card.publicCode}`);
  });

  it("“Enviar por WhatsApp” falla si el cliente no tiene teléfono o está en “no contactar”", async () => {
    const sinTel = await registerAndIssueByCedula(
      t.employee,
      t.business.id,
      { programId: program.id, cedula: cedula(), name: "Sin Tel", email: email(), acceptTerms: true },
      ctx,
    );
    await expect(cardWhatsAppLink(t.owner, t.business.id, sinTel.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await addProfileContactExclusion(t.owner, t.business.id, card.profile.id, { reason: "CUSTOMER_REQUEST" }, ctx);
    await expect(cardWhatsAppLink(t.owner, t.business.id, card.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("“Nueva tarjeta” inscribe al cliente en otro programa y no duplica si ya la tenía", async () => {
    const p2 = await createActiveProgram(t.owner, t.business.id, { name: "Segundo programa" });
    const created = await issueCardForProfile(t.owner, t.business.id, { programId: p2.id, profileId: card.profile.id });
    expect(created.program.id).toBe(p2.id);
    expect(created.stampCount).toBe(0);
    const again = await issueCardForProfile(t.owner, t.business.id, { programId: p2.id, profileId: card.profile.id });
    expect(again.id).toBe(created.id);
  });

  it("“Nueva tarjeta” responde NOT_FOUND para un cliente de otro negocio", async () => {
    const other = await createTenantWithStaff({ category: "CAFE" });
    const otherProgram = await createActiveProgram(other.owner, other.business.id);
    await expect(
      issueCardForProfile(other.owner, other.business.id, { programId: otherProgram.id, profileId: card.profile.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("sin módulo de citas, la lista de citas agendadas es vacía", async () => {
    expect(await getUpcomingAppointments(t.owner, t.business.id, card.profile.id)).toEqual([]);
  });
});

const TZ = "America/Costa_Rica";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" }));
const day = (n: number) => addDaysToDate(todayIn(TZ), n);
const at = (date: string, h: number) => zonedTimeToUtc(date, h * 60, TZ);

describe("ficha del cliente: citas agendadas", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let carlos: Awaited<ReturnType<typeof createProfessional>>;
  let corte: Awaited<ReturnType<typeof createCatalogService>>;
  let profileId: string;

  beforeAll(async () => {
    t = await createTenantWithStaff({ category: "BARBERSHOP" });
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { timezone: TZ } }));
    carlos = await createProfessional(t.owner, t.business.id, { name: "Carlos" }, ctx);
    await replaceWeeklySchedule(t.owner, t.business.id, carlos.id, { shifts: ALL_WEEK }, ctx);
    corte = await createCatalogService(t.owner, t.business.id, { name: "Corte", durationMinutes: "30", price: "7500" }, ctx);
    const program = await createActiveProgram(t.owner, t.business.id);
    const joinCtx = { ...ctx, ip: `nextappt-${key().slice(2, 12)}` };
    const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Luis Cliente", email: email(), phone: "8888-1234", acceptTerms: true }, joinCtx, null);
    if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
    const c = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
    profileId = c.profileId!;
  });

  it("devuelve todas las citas activas a futuro del cliente, de la más próxima a la más lejana", async () => {
    const tarde = await createAppointment(
      t.owner,
      t.business.id,
      { professionalId: carlos.id, serviceId: corte.id, startsAt: at(day(5), 10).toISOString(), profileId },
      ctx,
    );
    const pronto = await createAppointment(
      t.owner,
      t.business.id,
      { professionalId: carlos.id, serviceId: corte.id, startsAt: at(day(3), 10).toISOString(), profileId },
      ctx,
    );
    const list = await getUpcomingAppointments(t.owner, t.business.id, profileId);
    expect(list.map((x) => x.id)).toEqual([pronto.id, tarde.id]);
    expect(list[0]).toMatchObject({ serviceName: "Corte", professionalName: "Carlos", status: "PENDING" });
  });

  it("es una lista vacía para un cliente sin citas a futuro", async () => {
    const program = await createActiveProgram(t.owner, t.business.id, { name: "Otro" });
    const joinCtx = { ...ctx, ip: `nextappt2-${key().slice(2, 12)}` };
    const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Sin Cita", email: email(), acceptTerms: true }, joinCtx, null);
    if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
    const c = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: joined.cardId } }));
    expect(await getUpcomingAppointments(t.owner, t.business.id, c.profileId!)).toEqual([]);
  });
});
