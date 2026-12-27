import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { anonymizeCustomer, getCustomerDetail, joinProgram, renameCustomer } from "@/server/modules/cards/service";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

describe("Editar el nombre del cliente desde el panel", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let manager: Awaited<ReturnType<typeof actorFor>>;
  let profileId: string;
  let cardId: string;

  beforeAll(async () => {
    t = await createTenantWithStaff();
    const m = await createTestUser();
    await addMember(t.business.id, m.id, "MANAGER");
    manager = await actorFor(m.id);
    const program = await createActiveProgram(t.owner, t.business.id);
    const tag = key().slice(2, 12);
    const joined = await joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Dieg0 Mora", email: `ren-${tag}@test.local`, acceptTerms: true }, { ...ctx, ip: `ren-${tag}` }, null);
    if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
    cardId = joined.cardId;
    const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }));
    profileId = card.profileId;
  });

  it("propietario y administrador corrigen el nombre; queda auditado sin guardar el nombre", async () => {
    expect(await renameCustomer(t.owner, t.business.id, profileId, { name: "  Diego Mora " }, ctx)).toEqual({ changed: true });
    expect((await getCustomerDetail(t.owner, t.business.id, profileId)).displayName).toBe("Diego Mora");
    expect(await renameCustomer(manager, t.business.id, profileId, { name: "Diego Mora Solís" }, ctx)).toEqual({ changed: true });
    expect(await renameCustomer(manager, t.business.id, profileId, { name: "Diego Mora Solís" }, ctx)).toEqual({ changed: false });

    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: profileId, action: "customer.renamed" } }));
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toMatch(/Diego/);
  });

  it("con un pase de Wallet, la tarjeta se vuelve a sincronizar", async () => {
    await withTenant(t.business.id, (tx) => tx.walletPass.create({ data: { businessId: t.business.id, cardId, platform: "GOOGLE", externalId: `scg_${key()}` } }));
    await withTenant(t.business.id, (tx) => tx.walletSyncEvent.deleteMany({ where: { cardId } }));
    await renameCustomer(t.owner, t.business.id, profileId, { name: "Diego M." }, ctx);
    const events = await withTenant(t.business.id, (tx) => tx.walletSyncEvent.findMany({ where: { cardId } }));
    expect(events).toHaveLength(1);
    expect(events[0]!.reason).toBe("customer_renamed");
  });

  it("valida el nombre", async () => {
    for (const name of ["", " a ", "x".repeat(101)]) {
      await expect(renameCustomer(t.owner, t.business.id, profileId, { name }, ctx), name).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });

  it("el empleado no puede; otro negocio → NOT_FOUND; un cliente eliminado no se edita", async () => {
    await expect(renameCustomer(t.employee, t.business.id, profileId, { name: "Otro" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = await createTenantWithStaff();
    await expect(renameCustomer(other.owner, other.business.id, profileId, { name: "Otro" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });

    await anonymizeCustomer(t.owner, t.business.id, profileId, ctx);
    await expect(renameCustomer(t.owner, t.business.id, profileId, { name: "Vuelve" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getCustomerDetail(t.owner, t.business.id, profileId)).displayName).toBe("Cliente eliminado");
  });
});
