import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StaffActor } from "@/server/auth/rbac";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { addDaysToDate, todayIn, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import {
  addContactExclusion,
  addProfileContactExclusion,
  getProfileExclusion,
  listContactExclusions,
  removeContactExclusion,
} from "@/server/modules/messaging/exclusions";
import { campaignSendHistory, previewSegment, sampleContactable, segmentReachTx, type MarketingSendHistory } from "@/server/modules/messaging/segments";
import type { SegmentInput } from "@/server/modules/messaging/segments-domain";
import { anonymizeCustomer } from "@/server/modules/cards/service";
import { actorFor, addMember, createActiveProgram, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Costa_Rica"; // UTC−6: las 23:30 locales ya son el día siguiente en UTC
const NOW = new Date();
const TODAY = todayIn(TZ, NOW);
/** Instante a una hora local (minutos) de hace `n` días de negocio. */
const localAt = (n: number, minute = 12 * 60) => zonedTimeToUtc(addDaysToDate(TODAY, -n), minute, TZ);

type Tenant = Awaited<ReturnType<typeof createTenantWithStaff>> & { programId: string; manager: StaffActor };

async function crTenant(): Promise<Tenant> {
  const t = await createTenantWithStaff({ name: "Barbería Segmentos", category: "BARBERSHOP" });
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { country: "CR", timezone: TZ, currency: "CRC" } }));
  const program = await createActiveProgram(t.owner, t.business.id, { stampsRequired: 10 });
  const m = await createTestUser();
  await addMember(t.business.id, m.id, "MANAGER");
  return { ...t, programId: program.id, manager: await actorFor(m.id) };
}

let phoneSeq = 0;
const nextPhone = () => `+5068${String(1_000_000 + ++phoneSeq * 7 + Math.floor(Math.random() * 7)).slice(-7)}`;

interface ProfileOpts {
  name?: string;
  /** Teléfono E.164 del perfil (null = sin teléfono). Por defecto, uno nuevo. */
  phone?: string | null;
  /** WHATSAPP: número consentido, "self" (el del perfil), "withdrawn" (alta y luego baja) o nada (sin registros). */
  consent?: string | "self" | "withdrawn" | null;
  createdAt?: Date;
  anonymized?: boolean;
}

async function profile(t: Tenant, o: ProfileOpts = {}) {
  const phone = o.phone === undefined ? nextPhone() : o.phone;
  return withPlatform(async (tx) => {
    const customer = await tx.customer.create({ data: { email: `seg-${randomUUID().slice(0, 12)}@test.local` } });
    const p = await tx.customerBusinessProfile.create({
      data: {
        businessId: t.business.id,
        customerId: customer.id,
        displayName: o.name ?? "Cliente Prueba",
        phone,
        phoneE164: phone,
        termsAcceptedAt: o.createdAt ?? NOW,
        termsVersion: "t1",
        createdAt: o.createdAt ?? new Date(NOW.getTime() - 3_600_000),
        anonymizedAt: o.anonymized ? NOW : null,
      },
    });
    const base = { businessId: t.business.id, profileId: p.id, channel: "WHATSAPP" as const, actorType: "CUSTOMER" as const, actorId: customer.id };
    if (o.consent) {
      const consentPhone = o.consent === "withdrawn" || o.consent === "self" ? (phone ?? nextPhone()) : o.consent;
      await tx.consentRecord.create({ data: { ...base, action: "GRANTED", source: "SIGNUP_FORM", phoneE164: consentPhone, textVersion: "wa-test" } });
      if (o.consent === "withdrawn") await tx.consentRecord.create({ data: { ...base, action: "WITHDRAWN", source: "CUSTOMER_PORTAL" } });
    }
    return p;
  });
}
/** Perfil contactable: teléfono y consentimiento al mismo número. */
const contactable = (t: Tenant, o: Omit<ProfileOpts, "consent" | "phone"> = {}) => {
  const phone = nextPhone();
  return profile(t, { ...o, phone, consent: phone });
};

async function card(t: Tenant, profileId: string, o: { stampCount?: number; status?: "ACTIVE" | "COMPLETED"; programId?: string } = {}) {
  return withPlatform((tx) =>
    tx.loyaltyCard.create({
      data: {
        businessId: t.business.id,
        programId: o.programId ?? t.programId,
        profileId,
        publicCode: `pc_${randomUUID().replace(/-/g, "")}`,
        stampCount: o.stampCount ?? 0,
        status: o.status ?? "ACTIVE",
      },
    }),
  );
}

async function stamps(t: Tenant, cardId: string, ats: Date[]) {
  await withPlatform(async (tx) => {
    for (const at of ats) {
      await tx.stampTransaction.create({ data: { businessId: t.business.id, cardId, programId: t.programId, type: "STAMP", delta: 1, cycle: 1, createdAt: at } });
    }
  });
}

/** Perfil con días de actividad (un sello por instante). */
async function activeProfile(t: Tenant, ats: Date[], o: ProfileOpts = {}) {
  const p = await profile(t, o);
  const c = await card(t, p.id);
  await stamps(t, c.id, ats);
  return p;
}

async function reward(t: Tenant, cardId: string, o: { status?: "AVAILABLE" | "REDEEMED" | "EXPIRED"; expiresAt?: Date | null; cycle?: number } = {}) {
  return withPlatform((tx) =>
    tx.reward.create({
      data: {
        businessId: t.business.id,
        cardId,
        programId: t.programId,
        cycle: o.cycle ?? 1,
        description: "Corte gratis",
        status: o.status ?? "AVAILABLE",
        expiresAt: o.expiresAt ?? null,
        redeemedAt: o.status === "REDEEMED" ? NOW : null,
      },
    }),
  );
}

/** Barbero y servicio para registrar citas atendidas (visitas) directamente. */
async function catalog(t: Tenant) {
  return withPlatform(async (tx) => {
    const pro = await tx.professional.create({ data: { businessId: t.business.id, name: `Barbero ${randomUUID().slice(0, 4)}` } });
    const svc = await tx.catalogService.create({ data: { businessId: t.business.id, name: `Corte ${randomUUID().slice(0, 4)}`, durationMinutes: 30, priceCents: 500000 } });
    return { professionalId: pro.id, serviceId: svc.id };
  });
}

async function completedAppointment(
  t: Tenant,
  cat: { professionalId: string; serviceId: string },
  startsAt: Date,
  who: { profileId: string } | { guestName: string; guestPhone: string },
  voided = false,
) {
  return withPlatform((tx) =>
    tx.appointment.create({
      data: {
        businessId: t.business.id,
        ...cat,
        ...who,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        serviceName: "Corte",
        durationMinutes: 30,
        priceCents: 500000,
        status: "COMPLETED",
        completedAt: startsAt,
        attendanceVoidedAt: voided ? startsAt : null,
      },
    }),
  );
}

const reach = (t: Tenant, input: SegmentInput, history?: MarketingSendHistory) =>
  withTenant(t.business.id, (tx) => segmentReachTx(tx, t.business.id, input, NOW, history));
const ids = (r: { contactableProfileIds: string[] }) => [...r.contactableProfileIds].sort();

/** Ids del segmento: con todos contactables, los contactables SON el segmento. */
async function segmentIds(t: Tenant, input: SegmentInput) {
  const r = await reach(t, input);
  expect(r.contactables).toBe(r.segment);
  return ids(r);
}

describe("FREQUENT: días de actividad en los últimos D días (zona del negocio, días y no eventos)", () => {
  let t: Tenant;
  const p: Record<string, string> = {};

  beforeAll(async () => {
    t = await crTenant();
    const cat = await catalog(t);
    // Día D exacto (hoy − 10) a las 23:30 locales (en UTC ya es el día siguiente): cuenta.
    p.edge = (await activeProfile(t, [localAt(10, 23 * 60 + 30), localAt(0)])).id;
    // Hoy − 11 a las 23:30 locales: en UTC es hoy − 10, pero el día local queda fuera.
    p.outside = (await activeProfile(t, [localAt(11, 23 * 60 + 30), localAt(0)])).id;
    // Tres sellos el mismo día = 1 día de actividad.
    p.sameDay = (await activeProfile(t, [localAt(2, 9 * 60), localAt(2, 10 * 60), localAt(2, 11 * 60)])).id;
    // Sello hoy + cita atendida hace 3 días = 2 días.
    p.withVisit = (await activeProfile(t, [localAt(0)])).id;
    await completedAppointment(t, cat, localAt(3, 10 * 60), { profileId: p.withVisit });
    // Sello hoy + cita con asistencia ANULADA hace 3 días = 1 día.
    p.voided = (await activeProfile(t, [localAt(0)])).id;
    await completedAppointment(t, cat, localAt(3, 11 * 60), { profileId: p.voided }, true);
    // Cita atendida y sello el mismo día = 1 visita.
    p.apptAndStamp = (await activeProfile(t, [localAt(1, 10 * 60)])).id;
    await completedAppointment(t, cat, localAt(1, 9 * 60), { profileId: p.apptAndStamp });
    // Anonimizado con actividad suficiente: nunca entra.
    p.anon = (await activeProfile(t, [localAt(1), localAt(2)], { anonymized: true, consent: null })).id;
    // Consentimiento para todos los demás: así segmento = contactables y vemos los ids.
    await withPlatform(async (tx) => {
      for (const key of ["edge", "outside", "sameDay", "withVisit", "voided", "apptAndStamp"]) {
        const prof = await tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: p[key]! } });
        await tx.consentRecord.create({
          data: { businessId: t.business.id, profileId: prof.id, channel: "WHATSAPP", action: "GRANTED", source: "SIGNUP_FORM", phoneE164: prof.phoneE164, textVersion: "wa-test", actorType: "CUSTOMER", actorId: prof.customerId },
        });
      }
    });
  });

  it("F = 2, D = 10: entran el día D exacto y la cita no anulada; quedan fuera D + 1, los sellos del mismo día, la anulada y el anonimizado", async () => {
    expect(await segmentIds(t, { segment: "FREQUENT", minDays: 2, days: 10 })).toEqual([p.edge, p.withVisit].sort());
  });

  it("MIN_VISITS usa la misma definición: N = 1, D = 1 → actividad hoy o ayer (día local)", async () => {
    expect(await segmentIds(t, { segment: "MIN_VISITS", minDays: 1, days: 1 })).toEqual([p.edge, p.outside, p.withVisit, p.voided, p.apptAndStamp].sort());
  });

  it("MIN_VISITS N = 3, D = 30: nadie tiene 3 días distintos", async () => {
    expect((await reach(t, { segment: "MIN_VISITS", minDays: 3, days: 30 })).segment).toBe(0);
  });
});

describe("NEW: alta dentro de los últimos D días", () => {
  it("D = 30: entra el alta del día D exacto (fecha local); queda fuera D + 1 y el anonimizado", async () => {
    const t = await crTenant();
    const edge = await contactable(t, { createdAt: localAt(30, 0) });
    await contactable(t, { createdAt: localAt(31, 23 * 60 + 59) });
    await profile(t, { createdAt: localAt(1), anonymized: true, consent: null });
    const recent = await contactable(t, { createdAt: localAt(0) });
    expect(await segmentIds(t, { segment: "NEW", days: 30 })).toEqual([edge.id, recent.id].sort());
  });
});

describe("INACTIVE: última actividad (o alta) anterior a hoy − D", () => {
  it("D = 45: entra la última actividad de hace 46 días y el alta sin actividad de hace 46; no la de hace 45 ni el anonimizado", async () => {
    const t = await crTenant();
    const self = { consent: "self" as const };
    const old = await activeProfile(t, [localAt(60), localAt(46, 23 * 60 + 30)], { ...self, createdAt: localAt(70) });
    await activeProfile(t, [localAt(60), localAt(45, 0)], { ...self, createdAt: localAt(70) }); // día D exacto: aún no es inactivo
    await activeProfile(t, [localAt(90), localAt(5)], { ...self, createdAt: localAt(100) }); // volvió hace poco
    const neverCame = await profile(t, { ...self, createdAt: localAt(46) });
    await profile(t, { ...self, createdAt: localAt(10) }); // alta reciente sin actividad: no es inactivo
    await activeProfile(t, [localAt(100)], { anonymized: true, consent: null, createdAt: localAt(120) });
    expect(await segmentIds(t, { segment: "INACTIVE", days: 45 })).toEqual([old.id, neverCame.id].sort());
    // Un inactivo sin consentimiento está en el segmento pero no es contactable.
    await profile(t, { createdAt: localAt(300) });
    const r = await reach(t, { segment: "INACTIVE", days: 45 });
    expect(r).toMatchObject({ segment: 3, contactables: 2, excluded: { NO_CONSENT: 1 } });
  });
});

describe("NEAR_REWARD y REWARD_AVAILABLE (CA-PRO-04)", () => {
  let t: Tenant;
  const p: Record<string, string> = {};

  beforeAll(async () => {
    t = await crTenant();
    const inactiveProgram = await createActiveProgram(t.owner, t.business.id, { name: "Programa viejo", stampsRequired: 10 });
    await withPlatform((tx) => tx.loyaltyProgram.update({ where: { id: inactiveProgram.id }, data: { status: "INACTIVE" } }));

    p.eight = (await contactable(t)).id;
    await card(t, p.eight, { stampCount: 8 }); // 8/10, K = 2 → cerca
    p.seven = (await contactable(t)).id;
    await card(t, p.seven, { stampCount: 7 }); // le faltan 3
    p.full = (await contactable(t)).id;
    const full = await card(t, p.full, { stampCount: 10, status: "COMPLETED" });
    await reward(t, full.id); // 10/10 con recompensa AVAILABLE → no cerca, sí con premio
    p.pending = (await contactable(t)).id;
    const pending = await card(t, p.pending, { stampCount: 9 });
    await reward(t, pending.id); // tarjeta con recompensa pendiente (PRO-RN-07): no cuenta como cerca
    p.expiredReward = (await contactable(t)).id;
    const exp = await card(t, p.expiredReward, { stampCount: 0, status: "COMPLETED" });
    await reward(t, exp.id, { expiresAt: new Date(NOW.getTime() - 60_000) }); // vencida (perezosa): no cuenta
    p.redeemed = (await contactable(t)).id;
    const red = await card(t, p.redeemed, { stampCount: 0, status: "COMPLETED" });
    await reward(t, red.id, { status: "REDEEMED" });
    p.inactiveProgram = (await contactable(t)).id;
    await card(t, p.inactiveProgram, { stampCount: 9, programId: inactiveProgram.id });
    p.anon = (await profile(t, { anonymized: true, consent: null })).id;
    const anonCard = await card(t, p.anon, { stampCount: 9 });
    await reward(t, anonCard.id, { cycle: 1 });
  });

  it("8/10 con K = 2 está en Cerca de la recompensa; 7/10, 10/10 con premio, la recompensa pendiente y el programa inactivo no", async () => {
    expect(await segmentIds(t, { segment: "NEAR_REWARD", maxMissing: 2 })).toEqual([p.eight]);
    expect(await segmentIds(t, { segment: "NEAR_REWARD", maxMissing: 3 })).toEqual([p.eight, p.seven].sort());
  });

  it("Con premio sin canjear: recompensas AVAILABLE no vencidas (sin las canjeadas, vencidas ni anonimizados)", async () => {
    expect(await segmentIds(t, { segment: "REWARD_AVAILABLE" })).toEqual([p.full, p.pending].sort());
  });

  it("ALL: todos los perfiles sin anonimizar", async () => {
    const r = await reach(t, { segment: "ALL" });
    expect(r.segment).toBe(7);
  });
});

describe("Contactables: CA-PRO-03, deduplicación, frecuencia y lista no contactar", () => {
  let t: Tenant;
  let excludedPhone: string;

  beforeAll(async () => {
    t = await crTenant();
    const inactive = { createdAt: localAt(200) };
    // 10 inactivos: 4 con consentimiento WhatsApp (1 excluido, 1 con teléfono distinto del consentido) y 6 sin él.
    await contactable(t, { ...inactive, name: "Ana Uno" });
    await contactable(t, inactive);
    const ex = await contactable(t, inactive);
    excludedPhone = ex.phoneE164!;
    await profile(t, { ...inactive, phone: nextPhone(), consent: nextPhone() });
    for (let i = 0; i < 3; i++) await profile(t, inactive);
    for (let i = 0; i < 2; i++) await profile(t, { ...inactive, consent: "withdrawn" });
    await profile(t, { ...inactive, phone: null });
    // Fuera del segmento (activos hace poco), con consentimiento.
    await activeProfile(t, [localAt(1)], { consent: "self", createdAt: localAt(200) });
    await addContactExclusion(t.owner, t.business.id, { phone: ex.phoneE164!.slice(4), reason: "CUSTOMER_REQUEST" }, ctx);
  });

  it('CA-PRO-03: "Segmento: 10 · Contactables: 2" y el desglose suma 8 con sus motivos', async () => {
    const r = await previewSegment(t.manager, t.business.id, { segment: "INACTIVE", days: "45" }, NOW);
    expect(r).toMatchObject({ segment: 10, contactables: 2 });
    expect(r.excluded).toEqual({ NO_CONSENT: 6, INVALID_PHONE: 1, EXCLUDED: 1, FREQUENCY_LIMIT: 0, DUPLICATE_PHONE: 0 });
    // N-3: de los 6 sin consentimiento, 2 se dieron de baja (no suma aparte).
    expect(r.noConsentWithdrawn).toBe(2);
  });

  it("quitar el número de la lista lo vuelve contactable (en vivo)", async () => {
    const list = await listContactExclusions(t.owner, t.business.id);
    const row = list.active.find((x) => x.phoneE164 === excludedPhone)!;
    await removeContactExclusion(t.manager, t.business.id, row.id, ctx);
    expect((await previewSegment(t.owner, t.business.id, { segment: "INACTIVE" }, NOW)).contactables).toBe(3);
    await addContactExclusion(t.owner, t.business.id, { phone: excludedPhone, reason: "REPLIED_STOP" }, ctx);
    expect((await previewSegment(t.owner, t.business.id, { segment: "INACTIVE" }, NOW)).contactables).toBe(2);
  });

  it("PRO-RN-26: dos perfiles con el mismo número cuentan una vez y el ejemplo es el perfil más reciente", async () => {
    const t2 = await crTenant();
    const phone = nextPhone();
    await profile(t2, { phone, consent: phone, createdAt: localAt(20), name: "Viejo Perfil" });
    const newer = await profile(t2, { phone, consent: phone, createdAt: localAt(2), name: "Nuevo Perfil Apellido" });
    const r = await previewSegment(t2.owner, t2.business.id, { segment: "ALL" }, NOW);
    expect(r).toMatchObject({ segment: 2, contactables: 1, excluded: { DUPLICATE_PHONE: 1 } });
    expect(await sampleContactable(t2.manager, t2.business.id, { segment: "ALL" }, NOW)).toEqual({ profileId: newer.id, firstName: "Nuevo" });
  });

  it("PRO-RN-25: con envíos previos el número queda en límite de frecuencia; hoy no hay envíos (TODO INC-11)", async () => {
    const t3 = await crTenant();
    const a = await contactable(t3);
    await contactable(t3);
    const asked: string[][] = [];
    const history: MarketingSendHistory = {
      async sendsByPhone(_tx: Tx, _b: string, phones: readonly string[]) {
        asked.push([...phones]);
        return new Map([[a.phoneE164!, [new Date(NOW.getTime() - 3 * 86_400_000)]]]);
      },
    };
    const r = await reach(t3, { segment: "ALL" }, history);
    expect(r).toMatchObject({ segment: 2, contactables: 1, excluded: { FREQUENCY_LIMIT: 1 } });
    expect((await reach(t3, { segment: "ALL" }, campaignSendHistory)).contactables).toBe(2);
  });

  it("N-8: el teléfono de un invitado de una cita nunca entra en segmentos ni contactables", async () => {
    const t4 = await crTenant();
    const cat = await catalog(t4);
    const member = await contactable(t4);
    const before = await reach(t4, { segment: "ALL" });
    const guestPhone = "+50670001234";
    // El invitado vino muchas veces (incluso con el mismo número que un cliente) y su número está "consentido" en otro perfil.
    for (let i = 1; i <= 3; i++) await completedAppointment(t4, cat, localAt(i, 9 * 60), { guestName: "Invitado", guestPhone });
    await completedAppointment(t4, cat, localAt(4, 9 * 60), { guestName: "Otro", guestPhone: member.phoneE164! });
    const asked: string[] = [];
    const spy: MarketingSendHistory = {
      async sendsByPhone(_tx: Tx, _b: string, phones: readonly string[]) {
        asked.push(...phones);
        return new Map();
      },
    };
    for (const input of [
      { segment: "ALL" },
      { segment: "FREQUENT", minDays: 1, days: 10 },
      { segment: "MIN_VISITS", minDays: 1, days: 10 },
      { segment: "INACTIVE", days: 1 },
      { segment: "NEW", days: 30 },
    ] as SegmentInput[]) {
      const r = await reach(t4, input, spy);
      expect(r.segment, input.segment).toBeLessThanOrEqual(before.segment);
    }
    expect((await reach(t4, { segment: "ALL" })).segment).toBe(before.segment);
    expect((await reach(t4, { segment: "FREQUENT", minDays: 1, days: 10 })).segment).toBe(0);
    expect(asked).not.toContain(guestPhone);
  });
});

describe('Lista "no contactar": servicio, historial, auditoría y permisos', () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await crTenant();
  });

  const auditRows = (entityId: string) =>
    withPlatform((tx) => tx.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));

  it("agrega normalizando a E.164, repetir no duplica, quitar guarda historial y vuelve a agregar crea otra fila", async () => {
    const r1 = await addContactExclusion(t.manager, t.business.id, { phone: "8877-6655", reason: "COMPLAINT" }, ctx);
    expect(r1.changed).toBe(true);
    expect(await addContactExclusion(t.owner, t.business.id, { phone: "+506 8877 6655", reason: "OTHER" }, ctx)).toEqual({ changed: false });
    let list = await listContactExclusions(t.owner, t.business.id);
    expect(list.active).toHaveLength(1);
    expect(list.active[0]).toMatchObject({ phoneE164: "+50688776655", reason: "COMPLAINT" });

    const id = r1.changed ? r1.id : "";
    expect(await removeContactExclusion(t.owner, t.business.id, id, ctx)).toEqual({ changed: true });
    expect(await removeContactExclusion(t.owner, t.business.id, id, ctx)).toEqual({ changed: false });
    list = await listContactExclusions(t.manager, t.business.id);
    expect(list.active).toHaveLength(0);
    expect(list.removed[0]).toMatchObject({ id, phoneE164: "+50688776655" });
    expect(list.removed[0]!.removedAt).toBeInstanceOf(Date);

    const r2 = await addContactExclusion(t.owner, t.business.id, { phone: "88776655", reason: "REPLIED_STOP" }, ctx);
    expect(r2.changed).toBe(true);
    const rows = await withTenant(t.business.id, (tx) => tx.contactExclusion.findMany({ where: { phoneE164: "+50688776655" } }));
    expect(rows).toHaveLength(2);

    // Agregar y quitar pueden caer en el mismo milisegundo: se compara sin depender del orden.
    const logs = await auditRows(id);
    expect(logs.map((l) => l.action).sort()).toEqual(["contact_exclusion.added", "contact_exclusion.removed"]);
    expect(logs.find((l) => l.action === "contact_exclusion.added")!.metadata).toMatchObject({ reason: "COMPLAINT", source: "LIST" });
    expect(JSON.stringify(logs.map((l) => l.metadata))).not.toContain("8877");
  });

  it("quitar usa la hora de la BD: no falla aunque created_at quede por delante del reloj de Node", async () => {
    // Reproduce de forma determinista el fallo intermitente: con new Date() la fila quedaba con
    // removed_at < created_at y violaba contact_exclusions_removed_chk.
    const created = await withTenant(t.business.id, (tx) =>
      tx.contactExclusion.create({ data: { businessId: t.business.id, phoneE164: "+50688770099", reason: "OTHER", createdAt: new Date(Date.now() + 5_000) } }),
    );
    expect(await removeContactExclusion(t.owner, t.business.id, created.id, ctx)).toEqual({ changed: true });
    const row = await withTenant(t.business.id, (tx) => tx.contactExclusion.findUniqueOrThrow({ where: { id: created.id } }));
    expect(row.removedAt!.getTime()).toBeGreaterThanOrEqual(row.createdAt.getTime());
    expect(row.removedById).toBe(t.owner.userId);
  });

  it("valida el número y el motivo", async () => {
    await expect(addContactExclusion(t.owner, t.business.id, { phone: "123", reason: "OTHER" }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { phone: expect.any(Array) } });
    await expect(addContactExclusion(t.owner, t.business.id, { phone: "88776600", reason: "LO_QUE_SEA" }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { reason: expect.any(Array) } });
  });

  it("desde la ficha: bloquea el teléfono del perfil; sin teléfono → PRECONDITION_FAILED", async () => {
    const p = await contactable(t);
    expect(await getProfileExclusion(t.owner, t.business.id, p.id)).toBeNull();
    const r = await addProfileContactExclusion(t.manager, t.business.id, p.id, {}, ctx);
    expect(r.changed).toBe(true);
    expect(await getProfileExclusion(t.manager, t.business.id, p.id)).toMatchObject({ reason: "CUSTOMER_REQUEST" });
    const logs = await auditRows(r.changed ? r.id : "");
    expect(logs[0]!.metadata).toMatchObject({ source: "PROFILE", profileId: p.id });
    const noPhone = await profile(t, { phone: null });
    await expect(addProfileContactExclusion(t.owner, t.business.id, noPhone.id, {}, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("la BD solo admite quitar: no se cambia el número ni se borra la fila; tampoco dos vigentes del mismo número", async () => {
    const r = await addContactExclusion(t.owner, t.business.id, { phone: "88770011", reason: "OTHER" }, ctx);
    const id = r.changed ? r.id : "";
    await expect(withTenant(t.business.id, (tx) => tx.contactExclusion.update({ where: { id }, data: { phoneE164: "+50688770012" } }))).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.contactExclusion.delete({ where: { id } }))).rejects.toThrow();
    await expect(
      withTenant(t.business.id, (tx) => tx.contactExclusion.create({ data: { businessId: t.business.id, phoneE164: "+50688770011", reason: "OTHER" } })),
    ).rejects.toThrow();
    await expect(
      withTenant(t.business.id, (tx) => tx.contactExclusion.create({ data: { businessId: t.business.id, phoneE164: "88770011", reason: "OTHER" } })),
    ).rejects.toThrow();
  });

  it("EMPLOYEE: FORBIDDEN para ver segmentos y para ver o cambiar la lista; el super admin lee pero no cambia", async () => {
    await expect(previewSegment(t.employee, t.business.id, { segment: "ALL" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(sampleContactable(t.employee, t.business.id, { segment: "ALL" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listContactExclusions(t.employee, t.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(addContactExclusion(t.employee, t.business.id, { phone: "88770099", reason: "OTHER" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const sa = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    await expect(listContactExclusions(sa, t.business.id)).resolves.toBeDefined();
    await expect(previewSegment(sa, t.business.id, { segment: "ALL" })).resolves.toBeDefined();
    await expect(addContactExclusion(sa, t.business.id, { phone: "88770098", reason: "OTHER" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(sampleContactable(sa, t.business.id, { segment: "ALL" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("parámetros inválidos → VALIDATION", async () => {
    await expect(previewSegment(t.owner, t.business.id, { segment: "FREQUENT", minDays: "0" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(previewSegment(t.owner, t.business.id, { segment: "BIRTHDAY" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("Aislamiento entre negocios (RLS e IDOR)", () => {
  it("cada negocio cuenta solo sus clientes y su lista; ids ajenos responden NOT_FOUND", async () => {
    const a = await crTenant();
    const b = await crTenant();
    const pa = await contactable(a);
    await contactable(a);
    await contactable(b);
    const exA = await addContactExclusion(a.owner, a.business.id, { phone: pa.phoneE164!, reason: "OTHER" }, ctx);

    expect((await previewSegment(b.owner, b.business.id, { segment: "ALL" })).segment).toBe(1);
    // La exclusión de A no afecta a B aunque B tuviera ese número.
    const pb = await profile(b, { phone: pa.phoneE164!, consent: pa.phoneE164! });
    expect((await previewSegment(b.owner, b.business.id, { segment: "ALL" })).contactables).toBe(2);
    expect((await listContactExclusions(b.owner, b.business.id)).active).toHaveLength(0);

    // IDOR: el dueño de B no puede quitar la exclusión de A ni ver perfiles de A con su negocio.
    await expect(removeContactExclusion(b.owner, b.business.id, exA.changed ? exA.id : "", ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addProfileContactExclusion(b.owner, b.business.id, pa.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getProfileExclusion(b.owner, b.business.id, pa.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Ni operar sobre el negocio de A.
    await expect(previewSegment(b.owner, a.business.id, { segment: "ALL" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(removeContactExclusion(b.owner, a.business.id, exA.changed ? exA.id : "", ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // RLS: desde el contexto de B la fila de A no existe.
    expect(await withTenant(b.business.id, (tx) => tx.contactExclusion.count({ where: { businessId: a.business.id } }))).toBe(0);
    expect(pb.id).toBeTruthy();
  });
});

describe("Revisión PO de INC-09: bordes de actividad (N-2) y anonimización con la lista (N-1)", () => {
  it("N-2a: el sello STAMP de una cita con la asistencia anulada cuenta como día de actividad", async () => {
    const t = await crTenant();
    const cat = await catalog(t);
    const p = await profile(t, { consent: "self", createdAt: localAt(100) });
    const c = await card(t, p.id);
    const appt = await completedAppointment(t, cat, localAt(3, 10 * 60), { profileId: p.id }, true);
    await withPlatform((tx) =>
      tx.stampTransaction.create({
        data: { businessId: t.business.id, cardId: c.id, programId: t.programId, type: "STAMP", delta: 1, cycle: 1, createdAt: localAt(3, 10 * 60 + 30), idempotencyKey: `appt_${appt.id.replace(/-/g, "")}` },
      }),
    );
    // La vista de visitas no lo cuenta (asistencia anulada y sello de cita), pero la actividad del segmento sí.
    const visits = await withTenant(t.business.id, (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM customer_visit_days WHERE profile_id = ${p.id}::uuid`);
    expect(visits[0]!.n).toBe(0);
    expect(await segmentIds(t, { segment: "FREQUENT", minDays: 1, days: 10 })).toEqual([p.id]);
    expect(await segmentIds(t, { segment: "INACTIVE", days: 45 })).toEqual([]);
  });

  it("N-2b: INACTIVE cuando la única actividad es un sello (sin visitas)", async () => {
    const t = await crTenant();
    const inactive = await activeProfile(t, [localAt(50)], { consent: "self", createdAt: localAt(100) });
    await activeProfile(t, [localAt(10)], { consent: "self", createdAt: localAt(100) });
    expect(await segmentIds(t, { segment: "INACTIVE", days: 45 })).toEqual([inactive.id]);
  });

  it("N-1: anonimizar a un cliente con el número en la lista deja la exclusión vigente; otro perfil con ese número cuenta como EXCLUDED", async () => {
    const t = await crTenant();
    const p = await contactable(t);
    const phone = p.phoneE164!;
    const ex = await addProfileContactExclusion(t.owner, t.business.id, p.id, { reason: "REPLIED_STOP" }, ctx);
    await anonymizeCustomer(t.owner, t.business.id, p.id, ctx);
    const row = await withTenant(t.business.id, (tx) => tx.contactExclusion.findUniqueOrThrow({ where: { id: ex.changed ? ex.id : "" } }));
    expect(row).toMatchObject({ phoneE164: phone, removedAt: null });
    expect((await listContactExclusions(t.owner, t.business.id)).active.map((x) => x.phoneE164)).toEqual([phone]);

    await profile(t, { phone, consent: phone });
    const r = await previewSegment(t.owner, t.business.id, { segment: "ALL" }, NOW);
    expect(r).toMatchObject({ segment: 1, contactables: 0, excluded: { EXCLUDED: 1 } });
  });
});
