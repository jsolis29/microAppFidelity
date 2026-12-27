import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { getCustomerDetail, joinProgram, listCustomers } from "@/server/modules/cards/service";
import { addStamp, getCardForStaff, lookupCard, redeemReward } from "@/server/modules/loyalty/service";
import { createProgram, getProgram, updateProgram } from "@/server/modules/programs/service";
import { listStaff } from "@/server/modules/staff/service";
import { updateBusiness } from "@/server/modules/businesses/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

/**
 * Pruebas de aislamiento multi-tenant e IDOR: un usuario del negocio B intenta acceder
 * a recursos del negocio A usando IDs/códigos reales de A.
 */
describe("Aislamiento entre negocios", () => {
  let a: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let b: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let aProgramId: string;
  let aCardId: string;
  let aCardCode: string;
  let aProfileId: string;
  let aRewardId: string;

  beforeAll(async () => {
    a = await createTenantWithStaff({ name: "Cafetería Central" });
    b = await createTenantWithStaff({ name: "Barbería Premium" });
    aProgramId = (await createActiveProgram(a.owner, a.business.id, { stampsRequired: 1 })).id;
    const joined = await joinProgram(a.business.slug, aProgramId, { cedula: cedula(), name: "Cliente A", email: `a-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
    if (joined.status !== "SESSION_CREATED") throw new Error();
    aCardId = joined.cardId;
    await addStamp(a.employee, a.business.id, { cardId: aCardId, idempotencyKey: key() }, ctx);
    const card = await getCardForStaff(a.employee, a.business.id, aCardId);
    aCardCode = card.publicCode;
    aProfileId = card.profile.id;
    aRewardId = card.rewards[0]!.id;
  });

  it("no encuentra por código QR una tarjeta de otro negocio", async () => {
    await expect(lookupCard(b.employee, b.business.id, aCardCode)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("no puede sellar una tarjeta ajena aunque conozca su ID (IDOR)", async () => {
    await expect(addStamp(b.employee, b.business.id, { cardId: aCardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("no puede canjear una recompensa ajena", async () => {
    await expect(redeemReward(b.owner, b.business.id, { rewardId: aRewardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const reward = await withTenant(a.business.id, (tx) => tx.reward.findUniqueOrThrow({ where: { id: aRewardId } }));
    expect(reward.status).toBe("AVAILABLE");
  });

  it("no puede operar en otro negocio pasando su businessId (tenant del cliente no confiable)", async () => {
    await expect(addStamp(b.employee, a.business.id, { cardId: aCardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(listCustomers(b.owner, a.business.id, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(listStaff(b.owner, a.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateBusiness(b.owner, a.business.id, {}, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("no ve clientes, perfiles ni programas de otro negocio", async () => {
    await expect(getCustomerDetail(b.owner, b.business.id, aProfileId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getProgram(b.owner, b.business.id, aProgramId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateProgram(b.owner, b.business.id, aProgramId, { name: "Hack", stampsRequired: 1, rewardDescription: "Gratis" }, ctx),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const list = await listCustomers(b.owner, b.business.id, {});
    expect(list.items.every((p) => p.businessId === b.business.id)).toBe(true);
  });

  it("las FKs compuestas impiden crear tarjetas que mezclen negocios", async () => {
    const bProgram = await createActiveProgram(b.owner, b.business.id);
    await expect(
      withPlatform((tx) =>
        tx.loyaltyCard.create({
          data: { businessId: b.business.id, programId: bProgram.id, profileId: aProfileId, publicCode: "X".repeat(20) },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("Roles y permisos (RBAC)", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  beforeAll(async () => {
    t = await createTenantWithStaff();
  });

  it("un empleado no puede crear programas ni gestionar personal ni editar el negocio", async () => {
    await expect(
      createProgram(t.employee, t.business.id, { name: "X", stampsRequired: 2, rewardDescription: "y" }, ctx),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listStaff(t.employee, t.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateBusiness(t.employee, t.business.id, {}, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("un negocio suspendido no puede registrar sellos", async () => {
    const t2 = await createTenantWithStaff();
    const p = await createActiveProgram(t2.owner, t2.business.id);
    const j = await joinProgram(t2.business.slug, p.id, { cedula: cedula(), name: "Cliente S", email: `s-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
    if (j.status !== "SESSION_CREATED") throw new Error();
    await withPlatform((tx) => tx.business.update({ where: { id: t2.business.id }, data: { status: "SUSPENDED" } }));
    const { actorFor } = await import("../support/factories");
    const employee = await actorFor(t2.employee.userId); // re-resuelve el estado actual
    await expect(addStamp(employee, t2.business.id, { cardId: j.cardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
