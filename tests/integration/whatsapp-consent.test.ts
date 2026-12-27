import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomerActor, StaffActor } from "@/server/auth/rbac";
import { resolveCustomerActor } from "@/server/auth/session-store";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { es } from "@/i18n/es";
import { anonymizeCustomer, exportCustomerData, joinProgram } from "@/server/modules/cards/service";
import {
  getConsentOverview,
  grantMyWhatsAppConsent,
  listMyWhatsAppConsents,
  staffWithdrawConsent,
  withdrawMyWhatsAppConsent,
} from "@/server/modules/messaging/consent";
import { normalizePhone } from "@/server/modules/messaging/phone";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(async () => {
  await disconnectPrisma();
});

type Tenant = Awaited<ReturnType<typeof createTenantWithStaff>> & { programId: string; manager: StaffActor };

/** Negocio de Costa Rica (los de prueba son de CO por defecto) con un programa activo y un MANAGER. */
async function crTenant(): Promise<Tenant> {
  const t = await createTenantWithStaff();
  await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { country: "CR", timezone: "America/Costa_Rica", currency: "CRC" } }));
  const program = await createActiveProgram(t.owner, t.business.id);
  const m = await createTestUser();
  await addMember(t.business.id, m.id, "MANAGER");
  return { ...t, programId: program.id, manager: await actorFor(m.id) };
}

const joinCtx = () => ({ ...ctx, ip: `wa-${key().slice(2, 14)}` });
const email = () => `cli-${randomUUID().slice(0, 8)}@test.local`;

async function join(t: Tenant, input: Record<string, unknown>, current: CustomerActor | null = null) {
  return joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Ana Cliente", email: email(), acceptTerms: true, ...input }, joinCtx(), current);
}

/** Alta de un cliente nuevo: devuelve su sesión (actor) y su perfil en el negocio. */
async function newCustomer(t: Tenant, input: Record<string, unknown> = {}) {
  const r = await join(t, input);
  if (r.status !== "SESSION_CREATED") throw new Error(`alta inesperada: ${r.status}`);
  const customer = (await resolveCustomerActor(r.session.token))!;
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: r.cardId }, include: { profile: true } }));
  return { customer, profile: card.profile };
}

const records = (businessId: string, profileId: string) =>
  withTenant(businessId, (tx) => tx.consentRecord.findMany({ where: { profileId }, orderBy: [{ createdAt: "asc" }, { seq: "asc" }] }));
const profileOf = (businessId: string, id: string) => withTenant(businessId, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id } }));

describe("Alta pública con consentimiento WhatsApp (PRO-11)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await crTenant();
  });

  it("sin la casilla: guarda el teléfono E.164 y no registra consentimiento WhatsApp", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-1234" });
    expect(profile.phone).toBe("8888-1234");
    expect(profile.phoneE164).toBe("+50688881234");
    expect(profile.marketingOptIn).toBe(false);
    expect(await records(t.business.id, profile.id)).toEqual([]);
    const o = await getConsentOverview(t.owner, t.business.id, profile.id);
    expect(o.contactability).toEqual({ ok: false, reason: "NO_CONSENT" });
  });

  it("con la casilla: WHATSAPP GRANTED con número, versión del texto y origen; novedades aparte (GENERAL)", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "+506 7777 6666", whatsappOptIn: "on", marketingOptIn: "on" });
    const rs = await records(t.business.id, profile.id);
    expect(rs.map((r) => [r.channel, r.action, r.source])).toEqual([
      ["GENERAL", "GRANTED", "SIGNUP_FORM"],
      ["WHATSAPP", "GRANTED", "SIGNUP_FORM"],
    ]);
    const wa = rs[1]!;
    expect(wa).toMatchObject({ phoneE164: "+50677776666", textVersion: es.consent.whatsappTextVersion, actorType: "CUSTOMER", actorId: customer.customerId });
    expect(wa.ip).toMatch(/^wa-/);
    expect(rs[0]!.textVersion).toBe(es.consent.generalTextVersion);
    expect((await profileOf(t.business.id, profile.id)).marketingOptIn).toBe(true);
    expect((await getConsentOverview(t.owner, t.business.id, profile.id)).contactability).toEqual({ ok: true, phoneE164: "+50677776666" });
    // Auditoría sin el teléfono.
    const logs = await withPlatform((tx) => tx.auditLog.findMany({ where: { entityId: profile.id, action: "consent.granted" } }));
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs.map((l) => l.metadata))).not.toContain("7777");
  });

  it("CA-PRO-11: la casilla sin teléfono → error de validación en el teléfono y no se crea nada", async () => {
    const mail = email();
    await expect(
      joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Sin Tel", email: mail, acceptTerms: true, whatsappOptIn: "on" }, joinCtx(), null),
    ).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { phone: ["Indica tu número de WhatsApp para recibir promociones"] } });
    expect(await withPlatform((tx) => tx.customer.count({ where: { email: mail } }))).toBe(0);
  });

  it("la casilla con un teléfono que no se puede normalizar → error de validación", async () => {
    await expect(join(t, { phone: "1234", whatsappOptIn: "on" })).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { phone: [es.consent.phoneInvalid] },
    });
  });

  it("sin la casilla, un teléfono no normalizable se acepta como antes (phone_e164 vacío)", async () => {
    const { profile } = await newCustomer(t, { phone: "123" });
    expect(profile.phone).toBe("123");
    expect(profile.phoneE164).toBeNull();
  });

  it("cliente que vuelve con su sesión: marcar de nuevo registra un alta nueva; desmarcar no retira nada", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-0001", whatsappOptIn: "on" });
    const mail = (await withPlatform((tx) => tx.customer.findUniqueOrThrow({ where: { id: customer.customerId } }))).email;
    await withdrawMyWhatsAppConsent(customer, profile.id, ctx);
    const again = (input: Record<string, unknown>) =>
      joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Ana Cliente", email: mail, acceptTerms: true, ...input }, joinCtx(), customer);
    await again({ phone: "8888-0001" });
    expect((await records(t.business.id, profile.id)).map((r) => r.action)).toEqual(["GRANTED", "WITHDRAWN"]);
    await again({ phone: "8888-0001", whatsappOptIn: "on" });
    expect((await records(t.business.id, profile.id)).map((r) => r.action)).toEqual(["GRANTED", "WITHDRAWN", "GRANTED"]);
    // Ya vigente para el mismo número: no duplica.
    await again({ phone: "8888 0001", whatsappOptIn: "on" });
    expect(await records(t.business.id, profile.id)).toHaveLength(3);
  });

  it("cliente que vuelve con otro teléfono: el consentimiento no pasa al número nuevo (PRO-RN-24)", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-0002", whatsappOptIn: "on" });
    const mail = (await withPlatform((tx) => tx.customer.findUniqueOrThrow({ where: { id: customer.customerId } }))).email;
    await joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Ana", email: mail, acceptTerms: true, phone: "6000-0002" }, joinCtx(), customer);
    const rs = await records(t.business.id, profile.id);
    expect(rs.map((r) => [r.action, r.source])).toEqual([
      ["GRANTED", "SIGNUP_FORM"],
      ["WITHDRAWN", "PHONE_CHANGED"],
    ]);
    const p = await profileOf(t.business.id, profile.id);
    expect([p.phone, p.phoneE164]).toEqual(["6000-0002", "+50660000002"]);
    expect((await getConsentOverview(t.owner, t.business.id, profile.id)).contactability).toEqual({ ok: false, reason: "NO_CONSENT" });
  });

  it("un cambio de teléfono por fuera del flujo deja de ser contactable hasta un nuevo consentimiento", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-0003", whatsappOptIn: "on" });
    await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.update({ where: { id: profile.id }, data: { phoneE164: "+50660000003" } }));
    expect((await getConsentOverview(t.owner, t.business.id, profile.id)).contactability).toEqual({ ok: false, reason: "PHONE_CHANGED" });
    expect((await listMyWhatsAppConsents(customer))[0]).toMatchObject({ contactable: false, phoneChanged: true });
    await grantMyWhatsAppConsent(customer, profile.id, { phone: "6000-0003", accept: "on" }, ctx);
    expect((await getConsentOverview(t.owner, t.business.id, profile.id)).contactability).toEqual({ ok: true, phoneE164: "+50660000003" });
  });

  it("con un correo existente SIN su sesión no se registra consentimiento (no se consiente por otro)", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-0004" });
    const mail = (await withPlatform((tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: profile.id }, include: { customer: true } }))).customer.email;
    const r = await joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Otro", email: mail, acceptTerms: true, phone: "8888-0004", whatsappOptIn: "on" }, joinCtx(), null);
    // Revisión PO N-1: se avisa que debe aceptar desde Mis tarjetas (no se pierde en silencio).
    expect(r).toEqual({ status: "CHECK_EMAIL", whatsappPending: true });
    expect(await records(t.business.id, profile.id)).toEqual([]);
    const r2 = await joinProgram(t.business.slug, t.programId, { cedula: cedula(), name: "Otro", email: mail, acceptTerms: true }, joinCtx(), null);
    expect(r2).toEqual({ status: "CHECK_EMAIL", whatsappPending: false });
  });
});

describe("Portal del cliente: retirar y volver a aceptar (PRO-12, CA-PRO-12)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await crTenant();
  });

  it("retira con un toque (efecto inmediato), es idempotente y puede volver a aceptar con su número", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-1111", whatsappOptIn: "on" });
    const mine = await listMyWhatsAppConsents(customer);
    expect(mine).toEqual([
      { profileId: profile.id, businessName: t.business.name, status: "GRANTED", phone: "+50688881111", contactable: true, phoneChanged: false },
    ]);

    expect(await withdrawMyWhatsAppConsent(customer, profile.id, ctx)).toEqual({ changed: true });
    expect((await getConsentOverview(t.owner, t.business.id, profile.id)).contactability).toEqual({ ok: false, reason: "NO_CONSENT" });
    expect(await withdrawMyWhatsAppConsent(customer, profile.id, ctx)).toEqual({ changed: false });
    const after = await records(t.business.id, profile.id);
    expect(after.map((r) => [r.action, r.source])).toEqual([
      ["GRANTED", "SIGNUP_FORM"],
      ["WITHDRAWN", "CUSTOMER_PORTAL"],
    ]);
    expect((await listMyWhatsAppConsents(customer))[0]).toMatchObject({ status: "WITHDRAWN", contactable: false });

    await expect(grantMyWhatsAppConsent(customer, profile.id, { phone: "8888-1111" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(grantMyWhatsAppConsent(customer, profile.id, { accept: "on" }, ctx)).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { phone: [es.consent.phoneRequired] },
    });
    expect(await grantMyWhatsAppConsent(customer, profile.id, { phone: "8888 1111", accept: "on" }, ctx)).toEqual({ changed: true });
    const last = (await records(t.business.id, profile.id)).at(-1)!;
    expect(last).toMatchObject({ action: "GRANTED", source: "CUSTOMER_PORTAL", phoneE164: "+50688881111", textVersion: es.consent.whatsappTextVersion });
    expect(await grantMyWhatsAppConsent(customer, profile.id, { phone: "88881111", accept: "on" }, ctx)).toEqual({ changed: false });
  });

  it("aceptar con un número nuevo actualiza el teléfono del perfil y registra el retiro por cambio", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-2222", whatsappOptIn: "on" });
    await grantMyWhatsAppConsent(customer, profile.id, { phone: "+506 6000 2222", accept: "on" }, ctx);
    expect((await records(t.business.id, profile.id)).map((r) => [r.action, r.source, r.phoneE164])).toEqual([
      ["GRANTED", "SIGNUP_FORM", "+50688882222"],
      ["WITHDRAWN", "PHONE_CHANGED", null],
      ["GRANTED", "CUSTOMER_PORTAL", "+50660002222"],
    ]);
    expect((await profileOf(t.business.id, profile.id)).phoneE164).toBe("+50660002222");
  });

  it("no puede tocar el perfil de otro cliente (NOT_FOUND)", async () => {
    const a = await newCustomer(t, { phone: "8888-3333", whatsappOptIn: "on" });
    const b = await newCustomer(t, { phone: "8888-4444" });
    await expect(withdrawMyWhatsAppConsent(b.customer, a.profile.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(grantMyWhatsAppConsent(b.customer, a.profile.id, { phone: "8888-4444", accept: "on" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(withdrawMyWhatsAppConsent(b.customer, "no-es-uuid", ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await records(t.business.id, a.profile.id)).map((r) => r.action)).toEqual(["GRANTED"]);
  });
});

describe("Panel: historial y baja registrada por el personal (PRO-13, PRO-15)", () => {
  let t: Tenant;
  let other: Tenant;
  beforeAll(async () => {
    [t, other] = await Promise.all([crTenant(), crTenant()]);
  });

  it("el EMPLOYEE registra la baja con nota; OWNER y MANAGER ven el historial con quién la registró", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-5555", whatsappOptIn: "on" });
    expect(await staffWithdrawConsent(t.employee, t.business.id, profile.id, { note: "respondió BAJA" }, ctx)).toEqual({ changed: true });
    expect(await staffWithdrawConsent(t.employee, t.business.id, profile.id, {}, ctx)).toEqual({ changed: false });

    for (const viewer of [t.owner, t.manager]) {
      const o = await getConsentOverview(viewer, t.business.id, profile.id);
      expect(o.whatsapp.status).toBe("WITHDRAWN");
      expect(o.contactability).toEqual({ ok: false, reason: "NO_CONSENT" });
      expect(o.history.map((h) => [h.action, h.source, h.actorType])).toEqual([
        ["WITHDRAWN", "STAFF", "USER"],
        ["GRANTED", "SIGNUP_FORM", "CUSTOMER"],
      ]);
      expect(o.history[0]).toMatchObject({ note: "respondió BAJA", actorName: t.employee.name });
    }
  });

  it("valida la nota (máx. 200) y el canal", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-5556", whatsappOptIn: "on" });
    await expect(staffWithdrawConsent(t.owner, t.business.id, profile.id, { note: "x".repeat(201) }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(staffWithdrawConsent(t.owner, t.business.id, profile.id, { channel: "EMAIL" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("la baja de GENERAL por el personal mantiene marketingOptIn sincronizado", async () => {
    const { profile } = await newCustomer(t, { marketingOptIn: "on" });
    expect((await profileOf(t.business.id, profile.id)).marketingOptIn).toBe(true);
    await staffWithdrawConsent(t.manager, t.business.id, profile.id, { channel: "GENERAL" }, ctx);
    expect((await profileOf(t.business.id, profile.id)).marketingOptIn).toBe(false);
  });

  it("el EMPLOYEE no puede leer el historial (FORBIDDEN)", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-6666", whatsappOptIn: "on" });
    await expect(getConsentOverview(t.employee, t.business.id, profile.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("otro negocio → NOT_FOUND (por negocio y por id de perfil ajeno)", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-7777", whatsappOptIn: "on" });
    await expect(getConsentOverview(other.owner, t.business.id, profile.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(staffWithdrawConsent(other.employee, t.business.id, profile.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Con su propio negocio pero el perfil de otro tenant.
    await expect(getConsentOverview(other.owner, other.business.id, profile.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(staffWithdrawConsent(other.owner, other.business.id, profile.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await records(t.business.id, profile.id)).map((r) => r.action)).toEqual(["GRANTED"]);
  });
});

describe("Base de datos: libro de solo inserción, CHECKs y RLS", () => {
  let t: Tenant;
  let other: Tenant;
  beforeAll(async () => {
    [t, other] = await Promise.all([crTenant(), crTenant()]);
  });

  it("UPDATE y DELETE sobre consent_records fallan (trigger)", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-8888", whatsappOptIn: "on" });
    const [r] = await records(t.business.id, profile.id);
    await expect(withTenant(t.business.id, (tx) => tx.consentRecord.update({ where: { id: r!.id }, data: { action: "WITHDRAWN" } }))).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.consentRecord.deleteMany({ where: { profileId: profile.id } }))).rejects.toThrow();
    await expect(withPlatform((tx) => tx.consentRecord.delete({ where: { id: r!.id } }))).rejects.toThrow();
    await expect(withPlatform((tx) => tx.$executeRaw`UPDATE consent_records SET note = 'x' WHERE id = ${r!.id}::uuid`)).rejects.toThrow(/solo inserción/);
    expect(await records(t.business.id, profile.id)).toHaveLength(1);
  });

  it("CHECKs: el personal no puede dar un alta (D5) y un alta WhatsApp exige número y versión", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-9999" });
    const base = { businessId: t.business.id, profileId: profile.id, channel: "WHATSAPP" as const, actorType: "USER" as const, actorId: t.owner.userId };
    const insert = (data: Record<string, unknown>) => withTenant(t.business.id, (tx) => tx.consentRecord.create({ data: { ...base, ...data } as never }));
    await expect(insert({ action: "GRANTED", source: "STAFF", phoneE164: "+50688889999", textVersion: "v" })).rejects.toThrow();
    await expect(insert({ action: "GRANTED", source: "CUSTOMER_PORTAL", textVersion: "v" })).rejects.toThrow();
    await expect(insert({ action: "GRANTED", source: "CUSTOMER_PORTAL", phoneE164: "+50688889999" })).rejects.toThrow();
    await expect(insert({ action: "GRANTED", source: "CUSTOMER_PORTAL", phoneE164: "88889999", textVersion: "v" })).rejects.toThrow();
    await expect(insert({ action: "WITHDRAWN", source: "STAFF", note: "x".repeat(201) })).rejects.toThrow();
    await expect(insert({ action: "WITHDRAWN", source: "STAFF", actorType: "SYSTEM" })).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.customerBusinessProfile.update({ where: { id: profile.id }, data: { phoneE164: "8888 9999" } }))).rejects.toThrow();
    expect(await records(t.business.id, profile.id)).toEqual([]);
  });

  it("RLS: otro tenant no ve ni escribe registros ajenos; sin contexto no hay filas", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-1010", whatsappOptIn: "on" });
    expect(await withTenant(other.business.id, (tx) => tx.consentRecord.count({ where: { profileId: profile.id } }))).toBe(0);
    expect(await withTenant(other.business.id, (tx) => tx.consentRecord.count({ where: { businessId: t.business.id } }))).toBe(0);
    await expect(
      withTenant(other.business.id, (tx) =>
        tx.consentRecord.create({
          data: { businessId: t.business.id, profileId: profile.id, channel: "WHATSAPP", action: "WITHDRAWN", source: "STAFF", actorType: "USER", actorId: other.owner.userId },
        }),
      ),
    ).rejects.toThrow();
    // FK compuesta: un registro de este negocio no puede apuntar a un perfil de otro.
    await expect(
      withTenant(other.business.id, (tx) =>
        tx.consentRecord.create({
          data: { businessId: other.business.id, profileId: profile.id, channel: "WHATSAPP", action: "WITHDRAWN", source: "STAFF", actorType: "USER", actorId: other.owner.userId },
        }),
      ),
    ).rejects.toThrow();
    expect(await prismaBase().consentRecord.count()).toBe(0);
  });

  it("purgar el negocio borra el libro en cascada (única excepción del trigger)", async () => {
    const x = await crTenant();
    await newCustomer(x, { phone: "8888-2020", whatsappOptIn: "on" });
    await withPlatform(async (tx) => {
      await tx.stampTransaction.deleteMany({ where: { businessId: x.business.id } });
      await tx.reward.deleteMany({ where: { businessId: x.business.id } });
      await tx.loyaltyCard.deleteMany({ where: { businessId: x.business.id } });
      await tx.business.delete({ where: { id: x.business.id } });
    });
    expect(await withPlatform((tx) => tx.consentRecord.count({ where: { businessId: x.business.id } }))).toBe(0);
  });
});

describe("Privacidad: anonimización y exportación (PRO-RN-27)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await crTenant();
  });

  it("la exportación incluye el historial de consentimiento y el teléfono E.164", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-3030", whatsappOptIn: "on", marketingOptIn: "on" });
    await withdrawMyWhatsAppConsent(customer, profile.id, ctx);
    const data = await exportCustomerData(t.owner, t.business.id, profile.id, ctx);
    expect(data.profile.phoneE164).toBe("+50688883030");
    expect(data.consents.map((c) => [c.channel, c.action, c.source])).toEqual([
      ["GENERAL", "GRANTED", "SIGNUP_FORM"],
      ["WHATSAPP", "GRANTED", "SIGNUP_FORM"],
      ["WHATSAPP", "WITHDRAWN", "CUSTOMER_PORTAL"],
    ]);
    expect(data.consents[1]).toMatchObject({ phoneE164: "+50688883030", textVersion: es.consent.whatsappTextVersion });
  });

  it("anonimizar retira todos los canales (ANONYMIZATION) y borra el teléfono E.164", async () => {
    const { customer, profile } = await newCustomer(t, { phone: "8888-4040", whatsappOptIn: "on", marketingOptIn: "on" });
    await staffWithdrawConsent(t.employee, t.business.id, profile.id, { note: "pidió la baja en caja" }, ctx);
    await grantMyWhatsAppConsent(customer, profile.id, { phone: "8888-4040", accept: "on" }, ctx);
    const before = await records(t.business.id, profile.id);
    expect(before.some((r) => r.phoneE164 && r.ip) && before.some((r) => r.note)).toBe(true);
    await anonymizeCustomer(t.owner, t.business.id, profile.id, ctx);

    // Revisión PO B-1: ninguna fila conserva número, IP ni nota; el resto de la constancia queda intacta.
    const after = await records(t.business.id, profile.id);
    expect(after).toHaveLength(before.length + 2);
    for (const r of after) {
      expect([r.phoneE164, r.ip, r.note]).toEqual([null, null, null]);
      expect(r.redactedAt).toBeInstanceOf(Date);
    }
    const keep = (r: (typeof after)[number]) => ({ ...r, phoneE164: null, ip: null, note: null, redactedAt: null });
    expect(after.slice(0, before.length).map(keep)).toEqual(before.map(keep));
    const p = await profileOf(t.business.id, profile.id);
    expect([p.phone, p.phoneE164, p.marketingOptIn]).toEqual([null, null, false]);
    const rs = await records(t.business.id, profile.id);
    expect(rs.slice(-2).map((r) => [r.channel, r.action, r.source, r.actorId])).toEqual([
      ["GENERAL", "WITHDRAWN", "ANONYMIZATION", t.owner.userId],
      ["WHATSAPP", "WITHDRAWN", "ANONYMIZATION", t.owner.userId],
    ]);
    const o = await getConsentOverview(t.owner, t.business.id, profile.id);
    expect(o.contactability).toEqual({ ok: false, reason: "ANONYMIZED" });
    expect(o.general.status).toBe("WITHDRAWN");
    // El cliente ya no ve el negocio ni puede volver a aceptar en ese perfil.
    expect(await listMyWhatsAppConsents(customer)).toEqual([]);
    await expect(grantMyWhatsAppConsent(customer, profile.id, { phone: "8888-4040", accept: "on" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Redacción del libro al anonimizar (revisión PO B-1)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await crTenant();
  });

  const redaction = { phoneE164: null, ip: null, note: null, redactedAt: new Date() };

  it("sin anonimizar, ni siquiera la redacción se permite", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-5050", whatsappOptIn: "on" });
    await expect(withTenant(t.business.id, (tx) => tx.consentRecord.updateMany({ where: { profileId: profile.id }, data: redaction }))).rejects.toThrow();
    expect((await records(t.business.id, profile.id))[0]).toMatchObject({ phoneE164: "+50688885050", redactedAt: null });
  });

  it("después de anonimizar cualquier otro UPDATE sigue rechazado; no se inserta una fila ya redactada", async () => {
    const { profile } = await newCustomer(t, { phone: "8888-6060", whatsappOptIn: "on" });
    await anonymizeCustomer(t.owner, t.business.id, profile.id, ctx);
    const [r] = await records(t.business.id, profile.id);
    const update = (data: Record<string, unknown>) => withTenant(t.business.id, (tx) => tx.consentRecord.update({ where: { id: r!.id }, data: data as never }));
    await expect(update({ phoneE164: "+50688886060" })).rejects.toThrow();
    await expect(update({ ip: "1.2.3.4" })).rejects.toThrow();
    await expect(update({ note: "x" })).rejects.toThrow();
    await expect(update({ source: "STAFF" })).rejects.toThrow();
    await expect(update({ textVersion: "otra" })).rejects.toThrow();
    await expect(update({ createdAt: new Date(0) })).rejects.toThrow();
    await expect(update({ redactedAt: null })).rejects.toThrow();
    await expect(update(redaction)).rejects.toThrow(); // ya redactada: no se repite
    await expect(withTenant(t.business.id, (tx) => tx.consentRecord.deleteMany({ where: { profileId: profile.id } }))).rejects.toThrow();
    await expect(
      withTenant(t.business.id, (tx) =>
        tx.consentRecord.create({
          data: { businessId: t.business.id, profileId: profile.id, channel: "WHATSAPP", action: "GRANTED", source: "CUSTOMER_PORTAL", textVersion: "v", actorType: "SYSTEM", redactedAt: new Date() } as never,
        }),
      ),
    ).rejects.toThrow();
    const again = await records(t.business.id, profile.id);
    expect(again.find((x) => x.id === r!.id)).toEqual(r);
  });
});

describe("Backfill de la migración (perfiles existentes)", () => {
  /**
   * Los perfiles "anteriores a la migración" no se pueden crear después de aplicarla, así que se ejecutan las
   * mismas sentencias del archivo de migración dentro de una transacción que se revierte al final.
   */
  it("normaliza phone_e164 igual que normalizePhone, migra el opt-in como GENERAL (no WhatsApp) y es idempotente", async () => {
    const dir = path.resolve("prisma/migrations");
    const folder = fs.readdirSync(dir).find((d) => d.endsWith("_whatsapp_consent"));
    const sql = fs.readFileSync(path.join(dir, folder!, "migration.sql"), "utf8");
    const phoneUpdate = /UPDATE "customer_business_profiles" p[\s\S]*?;/.exec(sql)?.[0];
    const generalInsert = /INSERT INTO "consent_records"[\s\S]*?;/.exec(sql)?.[0];
    expect(phoneUpdate).toBeDefined();
    expect(generalInsert).toBeDefined();

    const cr = await crTenant();
    const co = await createTenantWithStaff(); // país CO
    const phones = [
      "8888-1234", "+506 7777 6666", "00506 2222-3333", "506 6000 1111", "(4000) 1234", "1234", "9888-1234",
      "+5068888123", "+1 (555) 123-4567", "0057 300 123 4567", "3001234567", "+50618881234", "8888+1234", "  ",
    ];
    const ROLLBACK = new Error("rollback");
    await expect(
      withPlatform(async (tx) => {
        const make = async (businessId: string, phone: string | null, optIn: boolean) => {
          const c = await tx.customer.create({ data: { email: email() } });
          return tx.customerBusinessProfile.create({
            data: { businessId, customerId: c.id, displayName: "Legado", phone, termsAcceptedAt: new Date(), termsVersion: "v0", marketingOptIn: optIn },
          });
        };
        const rows: { id: string; phone: string; country: string }[] = [];
        for (const ph of phones) {
          rows.push({ id: (await make(cr.business.id, ph, false)).id, phone: ph, country: "CR" });
          rows.push({ id: (await make(co.business.id, ph, false)).id, phone: ph, country: "CO" });
        }
        const optIn = await make(cr.business.id, "8888-0000", true);
        const optOut = await make(cr.business.id, null, false);
        const anonymized = await make(cr.business.id, "8888-0001", true);
        await tx.customerBusinessProfile.update({ where: { id: anonymized.id }, data: { anonymizedAt: new Date(), phone: null } });
        // Ya normalizado a mano: el backfill no lo pisa.
        const preset = await make(cr.business.id, "8888-0002", false);
        await tx.customerBusinessProfile.update({ where: { id: preset.id }, data: { phoneE164: "+50699990000" } });

        for (let i = 0; i < 2; i++) {
          await tx.$executeRawUnsafe(phoneUpdate!);
          await tx.$executeRawUnsafe(generalInsert!);
        }

        for (const r of rows) {
          const p = await tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: r.id } });
          const n = normalizePhone(r.phone, r.country);
          expect(p.phoneE164, `${r.country} ${r.phone}`).toBe(n.ok ? n.e164 : null);
          expect(p.phone).toBe(r.phone); // el original no se toca
        }
        expect((await tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: preset.id } })).phoneE164).toBe("+50699990000");

        const legacy = await tx.consentRecord.findMany({ where: { profileId: { in: [optIn.id, optOut.id, anonymized.id] } } });
        expect(legacy.map((l) => [l.profileId, l.channel, l.action, l.source, l.actorType, l.textVersion])).toEqual([
          [optIn.id, "GENERAL", "GRANTED", "MIGRATION", "SYSTEM", "legacy-novedades"],
        ]);
        expect(legacy[0]!.createdAt.getTime()).toBe(optIn.createdAt.getTime());
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  });
});
