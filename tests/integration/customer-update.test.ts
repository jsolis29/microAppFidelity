import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { anonymizeCustomer, getCustomerDetail, joinProgram, updateCustomer } from "@/server/modules/cards/service";
import { actorFor, addMember, cedula, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

describe("Editar los datos del cliente desde el panel", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let manager: Awaited<ReturnType<typeof actorFor>>;
  let programId: string;
  let profileId: string;
  let cardId: string;
  // Datos vigentes del cliente, que las pruebas van dejando para pasar sin cambios cuando toca.
  let curName = "Ana Pérez";
  let curCedula: string;
  let curEmail: string;

  beforeAll(async () => {
    t = await createTenantWithStaff();
    const m = await createTestUser();
    await addMember(t.business.id, m.id, "MANAGER");
    manager = await actorFor(m.id);
    const program = await createActiveProgram(t.owner, t.business.id);
    programId = program.id;
    const tag = key().slice(2, 12);
    curEmail = `edit-${tag}@test.local`;
    curCedula = cedula();
    const joined = await joinProgram(t.business.slug, programId, { cedula: curCedula, name: "Ana Lopez", email: curEmail, acceptTerms: true }, { ...ctx, ip: `edit-${tag}` }, null);
    if (joined.status !== "SESSION_CREATED") throw new Error("alta inesperada");
    cardId = joined.cardId;
    const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }));
    profileId = card.profileId;
  });

  it("corrige nombre, cédula, correo y teléfono; queda auditado sin guardar datos personales", async () => {
    curCedula = cedula();
    curEmail = `edit2-${key().slice(2, 10)}@test.local`;
    expect(await updateCustomer(t.owner, t.business.id, profileId, { name: "  Ana Pérez ", cedula: curCedula, email: curEmail, phone: "88887777" }, ctx)).toEqual({ changed: true });
    const d = await getCustomerDetail(t.owner, t.business.id, profileId);
    expect(d.displayName).toBe(curName);
    expect(d.cedula).toBe(curCedula);
    expect(d.customer.email).toBe(curEmail);
    expect(d.phone).toBe("88887777");

    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: profileId, action: "customer.updated" } }));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toMatch(/Ana|Pérez|88887777/);
  });

  it("sin cambios → changed:false y sin nueva auditoría", async () => {
    expect(await updateCustomer(manager, t.business.id, profileId, { name: curName, cedula: curCedula, email: curEmail, phone: "88887777" }, ctx)).toEqual({ changed: false });
    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: profileId, action: "customer.updated" } }));
    expect(audits).toHaveLength(1);
  });

  it("con un pase de Wallet, al cambiar el nombre la tarjeta se vuelve a sincronizar", async () => {
    await withTenant(t.business.id, (tx) => tx.walletPass.create({ data: { businessId: t.business.id, cardId, platform: "GOOGLE", externalId: `scg_${key()}` } }));
    await withTenant(t.business.id, (tx) => tx.walletSyncEvent.deleteMany({ where: { cardId } }));
    curName = "Ana P.";
    await updateCustomer(t.owner, t.business.id, profileId, { name: curName, cedula: curCedula, email: curEmail, phone: "88887777" }, ctx);
    const events = await withTenant(t.business.id, (tx) => tx.walletSyncEvent.findMany({ where: { cardId } }));
    expect(events).toHaveLength(1);
    expect(events[0]!.reason).toBe("customer_renamed");
  });

  it("correo de otra cuenta → CONFLICT; cédula de otro perfil del negocio → VALIDATION", async () => {
    const tag = key().slice(2, 12);
    const otherEmail = `other-${tag}@test.local`;
    const otherCedula = cedula();
    const j2 = await joinProgram(t.business.slug, programId, { cedula: otherCedula, name: "Otro Cliente", email: otherEmail, acceptTerms: true }, { ...ctx, ip: `other-${tag}` }, null);
    if (j2.status !== "SESSION_CREATED") throw new Error("alta inesperada");

    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: curName, cedula: curCedula, email: otherEmail, phone: "88887777" }, ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: curName, cedula: otherCedula, email: curEmail, phone: "88887777" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });

    // Tras los rechazos, los datos del cliente no cambiaron.
    const d = await getCustomerDetail(t.owner, t.business.id, profileId);
    expect(d.customer.email).toBe(curEmail);
    expect(d.cedula).toBe(curCedula);
  });

  it("valida los campos", async () => {
    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: "x", cedula: curCedula, email: curEmail }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: curName, cedula: "123", email: curEmail }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: curName, cedula: curCedula, email: "no-es-correo" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("el empleado no puede; otro negocio → NOT_FOUND; un cliente eliminado no se edita", async () => {
    await expect(updateCustomer(t.employee, t.business.id, profileId, { name: curName, cedula: curCedula, email: curEmail }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = await createTenantWithStaff();
    await expect(updateCustomer(other.owner, other.business.id, profileId, { name: curName, cedula: curCedula, email: curEmail }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });

    await anonymizeCustomer(t.owner, t.business.id, profileId, ctx);
    await expect(updateCustomer(t.owner, t.business.id, profileId, { name: "Vuelve", cedula: curCedula, email: curEmail }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
