import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { createCustomerInPerson } from "@/server/modules/cards/service";
import { cedula, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const email = () => `nuevo-${key().slice(2, 12)}@test.local`;
const profileOf = (businessId: string, id: string) => withTenant(businessId, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id }, include: { customer: true } }));

describe("crear cliente desde la lista (registro en el local)", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  beforeAll(async () => {
    t = await createTenantWithStaff({ category: "CAFE" });
  });

  it("OWNER crea el cliente con cédula, correo y términos aceptados en persona (auditado)", async () => {
    const mail = email();
    const ced = cedula();
    const { profileId, created } = await createCustomerInPerson(
      t.owner,
      t.business.id,
      { name: "Marta Vargas", cedula: ced, email: ` ${mail.toUpperCase()} `, phone: "8888-1234", acceptTerms: "on" },
      ctx,
    );
    expect(created).toBe(true);
    const p = await profileOf(t.business.id, profileId);
    expect(p).toMatchObject({ displayName: "Marta Vargas", cedula: ced, phone: "8888-1234", marketingOptIn: false });
    expect(p.termsAcceptedAt).toBeInstanceOf(Date);
    expect(p.customer.email).toBe(mail);
    const audits = await withTenant(t.business.id, (tx) => tx.auditLog.findMany({ where: { entityId: profileId, action: "customer.registered_in_person" } }));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(t.owner.userId);
  });

  it("un EMPLOYEE no puede crear clientes desde la lista", async () => {
    await expect(
      createCustomerInPerson(t.employee, t.business.id, { name: "No Permitido", cedula: cedula(), email: email(), acceptTerms: "on" }, ctx),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("si el correo ya es cliente, reutiliza su perfil sin pisar nombre ni cédula", async () => {
    const mail = email();
    const ced = cedula();
    const first = await createCustomerInPerson(t.owner, t.business.id, { name: "Original", cedula: ced, email: mail, acceptTerms: "on" }, ctx);
    const again = await createCustomerInPerson(t.owner, t.business.id, { name: "Otro", cedula: cedula(), email: mail, acceptTerms: "on" }, ctx);
    expect(again.profileId).toBe(first.profileId);
    expect(again.created).toBe(false);
    expect(await profileOf(t.business.id, first.profileId)).toMatchObject({ displayName: "Original", cedula: ced });
  });

  it("si la cédula ya es de otro cliente, reutiliza ese perfil y actualiza sus datos (incluido el correo)", async () => {
    const ced = cedula();
    const mail1 = email();
    const first = await createCustomerInPerson(t.owner, t.business.id, { name: "Primero", cedula: ced, email: mail1, phone: "8888-1111", acceptTerms: "on" }, ctx);
    // Mismo número de cédula, correo nuevo: es el mismo cliente. No se rechaza: se reutiliza su perfil y se actualizan
    // nombre, teléfono y, como el correo está libre, también el correo de la cuenta.
    const mail2 = email();
    const again = await createCustomerInPerson(t.owner, t.business.id, { name: "Segundo", cedula: ced, email: mail2, phone: "8888-2222", acceptTerms: "on" }, ctx);
    expect(again.created).toBe(false);
    expect(again.profileId).toBe(first.profileId);
    const p = await profileOf(t.business.id, first.profileId);
    expect(p).toMatchObject({ displayName: "Segundo", cedula: ced, phone: "8888-2222" });
    expect(p.customer.email).toBe(mail2);
  });

  it("exige cédula válida, correo y aceptación de términos", async () => {
    await expect(createCustomerInPerson(t.owner, t.business.id, { name: "Sin correo", cedula: cedula(), email: "", acceptTerms: "on" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createCustomerInPerson(t.owner, t.business.id, { name: "Sin términos", cedula: cedula(), email: email() }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createCustomerInPerson(t.owner, t.business.id, { name: "Mala cédula", cedula: "123", email: email(), acceptTerms: "on" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
