import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveCustomerActor } from "@/server/auth/session-store";
import type { StaffActor } from "@/server/auth/rbac";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform } from "@/server/db/tenant";
import { createBusiness, registerAnnualPayment, setBusinessTrialEnd } from "@/server/modules/businesses/service";
import { joinProgram, listCustomers, listMyCards } from "@/server/modules/cards/service";
import { addStamp, getCardForStaff } from "@/server/modules/loyalty/service";
import { getPlatformSettings, updatePlatformSettings } from "@/server/modules/platform/service";
import { createProgram } from "@/server/modules/programs/service";
import { actorFor, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

const DAY = 86_400_000;
const YEAR = 365 * DAY;

let admin: StaffActor;

beforeAll(async () => {
  admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
});

afterAll(async () => {
  // Deja la configuración global como estaba para los demás archivos.
  await updatePlatformSettings(admin, "subscription", {}, ctx);
  await disconnectPrisma();
});

const auditFor = (entityId: string, action: string) =>
  withPlatform((tx) => tx.auditLog.findMany({ where: { entityId, action }, orderBy: { createdAt: "asc" } }));

describe("Configuración global de suscripciones", () => {
  it("valida días de prueba (0–365) e instrucciones (máx. 1000)", async () => {
    for (const bad of [{ defaultTrialDays: "366" }, { defaultTrialDays: "-1" }, { defaultTrialDays: "2.5" }, { paymentInstructions: "x".repeat(1001) }]) {
      await expect(updatePlatformSettings(admin, "subscription", bad, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    }
    await updatePlatformSettings(admin, "subscription", { defaultTrialDays: "0", paymentInstructions: "SINPE 8888-8888\n<b>no html</b>" }, ctx);
    expect((await getPlatformSettings()).subscription).toEqual({ defaultTrialDays: 0, paymentInstructions: "SINPE 8888-8888\n<b>no html</b>" });
    await updatePlatformSettings(admin, "subscription", {}, ctx);
    expect((await getPlatformSettings()).subscription).toEqual({ defaultTrialDays: 30, paymentInstructions: "" });
  });

  it("solo el SUPER_ADMIN la cambia", async () => {
    const t = await createTenantWithStaff();
    await expect(updatePlatformSettings(t.owner, "subscription", { defaultTrialDays: "90" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("Prueba gratuita de negocios nuevos", () => {
  it("un negocio creado por el admin recibe trial_ends_at = ahora + días configurados", async () => {
    await updatePlatformSettings(admin, "subscription", { defaultTrialDays: "10" }, ctx);
    const before = Date.now();
    const b = await createBusiness(admin, { name: "Prueba Trial", country: "CR", timezone: "America/Costa_Rica", currency: "CRC", primaryColor: "#111827", secondaryColor: "#F59E0B", ownerEmail: `o-${key().slice(2, 10)}@test.local` }, ctx);
    const after = Date.now();
    expect(b.paidUntil).toBeNull();
    expect(b.trialEndsAt!.getTime()).toBeGreaterThanOrEqual(before + 10 * DAY);
    expect(b.trialEndsAt!.getTime()).toBeLessThanOrEqual(after + 10 * DAY);
    await updatePlatformSettings(admin, "subscription", {}, ctx);
  });
});

describe("Gestión de la suscripción por el super admin", () => {
  it("fija o extiende la prueba hasta el final del día local indicado (auditado)", async () => {
    const t = await createTenantWithStaff(); // America/Bogota (UTC-5)
    const r = await setBusinessTrialEnd(admin, t.business.id, { trialEndsOn: "2027-01-15" }, ctx);
    expect(r.trialEndsAt.toISOString()).toBe("2027-01-16T05:00:00.000Z");
    const logs = await auditFor(t.business.id, "business.trial_set");
    expect(logs).toHaveLength(1);
    expect(logs[0]!.metadata).toMatchObject({ from: null, to: "2027-01-16T05:00:00.000Z" });
  });

  it("rechaza fechas inválidas o demasiado lejanas", async () => {
    const t = await createTenantWithStaff();
    for (const trialEndsOn of ["2027-02-30", "15/01/2027", "2999-01-01"]) {
      await expect(setBusinessTrialEnd(admin, t.business.id, { trialEndsOn }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });

  it("registrar pago anual suma un año desde max(ahora, pagado hasta), con nota en la auditoría", async () => {
    const t = await createTenantWithStaff();
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { paidUntil: null } }));
    const before = Date.now();
    const first = await registerAnnualPayment(admin, t.business.id, { note: "SINPE ref 123" }, ctx);
    expect(first.paidUntil.getTime()).toBeGreaterThanOrEqual(before + YEAR);
    expect(first.paidUntil.getTime()).toBeLessThan(Date.now() + YEAR + 2 * DAY);
    const second = await registerAnnualPayment(admin, t.business.id, {}, ctx);
    const expected = new Date(first.paidUntil);
    expected.setUTCFullYear(expected.getUTCFullYear() + 1);
    expect(second.paidUntil).toEqual(expected);
    const logs = await auditFor(t.business.id, "business.payment_registered");
    expect(logs.map((l) => (l.metadata as { note: string | null }).note)).toEqual(["SINPE ref 123", null]);
  });

  it("el propietario no puede extender su prueba ni registrar pagos (FORBIDDEN)", async () => {
    const t = await createTenantWithStaff();
    await expect(setBusinessTrialEnd(t.owner, t.business.id, { trialEndsOn: "2027-01-15" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(registerAnnualPayment(t.owner, t.business.id, {}, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await auditFor(t.business.id, "business.payment_registered")).toHaveLength(0);
  });
});

describe("Negocio con la suscripción vencida", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let programId: string;
  let cardId: string;
  let customerToken: string;
  let owner: StaffActor;
  let employee: StaffActor;

  beforeAll(async () => {
    t = await createTenantWithStaff();
    programId = (await createActiveProgram(t.owner, t.business.id)).id;
    const j = await joinProgram(t.business.slug, programId, { cedula: cedula(), name: "Cliente V", email: `v-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
    if (j.status !== "SESSION_CREATED") throw new Error("se esperaba sesión");
    cardId = j.cardId;
    customerToken = j.session.token;
    // Terminó la prueba y nunca pagó.
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { trialEndsAt: new Date(Date.now() - DAY), paidUntil: null } }));
    owner = await actorFor(t.owner.userId); // re-resuelve con el estado actual
    employee = await actorFor(t.employee.userId);
  });

  it("la membresía trae los datos de suscripción (sin consultas extra)", () => {
    expect(owner.memberships[0]).toMatchObject({ businessId: t.business.id, paidUntil: null });
    expect(owner.memberships[0]!.trialEndsAt).toBeInstanceOf(Date);
  });

  it("el personal no puede sellar, crear programas ni leer clientes: SUBSCRIPTION_EXPIRED", async () => {
    await expect(addStamp(employee, t.business.id, { cardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({ code: "SUBSCRIPTION_EXPIRED" });
    await expect(createProgram(owner, t.business.id, { name: "Otro", stampsRequired: 3, rewardDescription: "x" }, ctx)).rejects.toMatchObject({
      code: "SUBSCRIPTION_EXPIRED",
    });
    await expect(listCustomers(owner, t.business.id, {})).rejects.toMatchObject({ code: "SUBSCRIPTION_EXPIRED" });
  });

  it("el SUPER_ADMIN sigue operando", async () => {
    const card = await getCardForStaff(admin, t.business.id, cardId);
    expect(card.id).toBe(cardId);
    const page = await listCustomers(admin, t.business.id, {});
    expect(page.total).toBe(1);
  });

  it("los clientes conservan sus tarjetas y el registro público sigue abierto", async () => {
    const customer = await resolveCustomerActor(customerToken);
    expect(customer).not.toBeNull();
    const cards = await listMyCards(customer!);
    expect(cards.map((c) => c.id)).toContain(cardId);
    const j2 = await joinProgram(t.business.slug, programId, { cedula: cedula(), name: "Cliente Nuevo", email: `n-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
    expect(j2.status).toBe("SESSION_CREATED");
  });

  it("tras registrar el pago, el personal vuelve a operar", async () => {
    await registerAnnualPayment(admin, t.business.id, { note: "transferencia" }, ctx);
    const emp = await actorFor(t.employee.userId);
    await expect(addStamp(emp, t.business.id, { cardId, idempotencyKey: key() }, ctx)).resolves.toBeTruthy();
  });

  it("un pago vencido también bloquea", async () => {
    const t2 = await createTenantWithStaff();
    await withPlatform((tx) => tx.business.update({ where: { id: t2.business.id }, data: { paidUntil: new Date(Date.now() - 1000) } }));
    const o = await actorFor(t2.owner.userId);
    await expect(listCustomers(o, t2.business.id, {})).rejects.toMatchObject({ code: "SUBSCRIPTION_EXPIRED" });
  });
});

describe("Backfill de la migración (negocios existentes)", () => {
  /**
   * Un negocio "anterior a la migración" no se puede crear después de aplicarla, así que se
   * ejecuta la misma sentencia UPDATE del archivo de migración dentro de una transacción que se
   * revierte al final (no afecta a otros tests).
   */
  it("marca como pagados por un año solo los negocios sin datos de suscripción", async () => {
    const dir = path.resolve("prisma/migrations");
    const folder = fs.readdirSync(dir).find((d) => d.endsWith("_subscription_trial"));
    const sql = fs.readFileSync(path.join(dir, folder!, "migration.sql"), "utf8");
    const update = /UPDATE "businesses"[\s\S]*?;/.exec(sql)?.[0];
    expect(update).toBeDefined();

    const legacy = await createTenantWithStaff();
    const trial = await createTenantWithStaff();
    const trialEnd = new Date(Date.now() + 5 * DAY);
    const ROLLBACK = new Error("rollback");
    await expect(
      withPlatform(async (tx) => {
        await tx.business.update({ where: { id: legacy.business.id }, data: { trialEndsAt: null, paidUntil: null } });
        await tx.business.update({ where: { id: trial.business.id }, data: { trialEndsAt: trialEnd, paidUntil: null } });
        await tx.$executeRawUnsafe(update!);
        const [l, tr] = await Promise.all([
          tx.business.findUniqueOrThrow({ where: { id: legacy.business.id }, select: { paidUntil: true, trialEndsAt: true } }),
          tx.business.findUniqueOrThrow({ where: { id: trial.business.id }, select: { paidUntil: true, trialEndsAt: true } }),
        ]);
        expect(l.trialEndsAt).toBeNull();
        expect(l.paidUntil!.getTime()).toBeGreaterThan(Date.now() + YEAR - 2 * DAY);
        expect(l.paidUntil!.getTime()).toBeLessThan(Date.now() + YEAR + 2 * DAY);
        expect(tr).toEqual({ paidUntil: null, trialEndsAt: trialEnd });
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  });
});
