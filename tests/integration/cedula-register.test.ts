import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp, findCardByCedula, registerAndIssueByCedula } from "@/server/modules/loyalty/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

const email = () => `caja-${key().slice(2, 12)}@test.local`;
const idk = () => randomUUID().replace(/-/g, "");
/** IP propia por llamada: evita agotar el límite por IP de joinProgram cuando corre toda la suite. */
const web = () => ({ ip: `caja-${key().slice(2, 12)}`, userAgent: "vitest" });

describe("caja: identificar y sellar al cliente por cédula", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let program: Awaited<ReturnType<typeof createActiveProgram>>;
  beforeAll(async () => {
    t = await createTenantWithStaff({ category: "CAFE" });
    program = await createActiveProgram(t.owner, t.business.id);
  });

  it("cédula desconocida pide registro; se da de alta al vuelo con correo y términos, y la tarjeta queda lista para sellar", async () => {
    const ced = cedula();
    const mail = email();
    expect((await findCardByCedula(t.employee, t.business.id, { programId: program.id, cedula: ced })).status).toBe("needs_registration");

    const card = await registerAndIssueByCedula(
      t.employee,
      t.business.id,
      { programId: program.id, cedula: ced, name: "Caja Cliente", email: mail, phone: "8888-0000", acceptTerms: true },
      ctx,
    );
    expect(card.stampCount).toBe(0);
    expect(card.program.id).toBe(program.id);
    const profile = await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: card.profile.id }, include: { customer: true } }));
    expect(profile).toMatchObject({ cedula: ced, phone: "8888-0000" });
    expect(profile.termsAcceptedAt).toBeInstanceOf(Date);
    expect(profile.customer.email).toBe(mail);

    // El sello funciona sobre esa tarjeta.
    const stamped = await addStamp(t.employee, t.business.id, { cardId: card.id, idempotencyKey: idk() }, ctx);
    expect(stamped.stampCount).toBe(1);

    // Ahora la cédula sí se encuentra y devuelve la MISMA tarjeta (no se duplica).
    const again = await findCardByCedula(t.employee, t.business.id, { programId: program.id, cedula: ced });
    expect(again.status).toBe("found");
    if (again.status === "found") expect(again.card.id).toBe(card.id);
  });

  it("reconoce a un cliente dado de alta por QR y, si no tenía tarjeta en el programa, se la emite", async () => {
    const ced = cedula();
    const p2 = await createActiveProgram(t.owner, t.business.id);
    const joined = await joinProgram(t.business.slug, p2.id, { cedula: ced, name: "QR Cliente", email: email(), acceptTerms: "on" }, web(), null);
    expect(joined.status).toBe("SESSION_CREATED");
    // En `program` (distinto a p2) todavía no tiene tarjeta: se la emite al identificarlo.
    const look = await findCardByCedula(t.employee, t.business.id, { programId: program.id, cedula: ced });
    expect(look.status).toBe("found");
    if (look.status === "found") {
      expect(look.card.program.id).toBe(program.id);
      expect(look.card.stampCount).toBe(0);
    }
  });

  it("no identifica a clientes de otro negocio ni acepta un programa ajeno", async () => {
    const other = await createTenantWithStaff({ category: "CAFE" });
    const otherProgram = await createActiveProgram(other.owner, other.business.id);
    const ced = cedula();
    await registerAndIssueByCedula(other.employee, other.business.id, { programId: otherProgram.id, cedula: ced, name: "Ajeno", email: email(), acceptTerms: true }, ctx);
    // Esa cédula existe en el otro negocio, pero desde el nuestro no se encuentra (RLS por negocio).
    expect((await findCardByCedula(t.employee, t.business.id, { programId: program.id, cedula: ced })).status).toBe("needs_registration");
    // Un programa de otro negocio responde NOT_FOUND (no se revela su existencia).
    await expect(findCardByCedula(t.employee, t.business.id, { programId: otherProgram.id, cedula: cedula() })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("exige cédula válida, correo y aceptación de términos para el alta al vuelo", async () => {
    await expect(registerAndIssueByCedula(t.employee, t.business.id, { programId: program.id, cedula: cedula(), name: "Sin correo", email: "", acceptTerms: true }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(registerAndIssueByCedula(t.employee, t.business.id, { programId: program.id, cedula: cedula(), name: "Sin términos", email: email(), acceptTerms: false }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(registerAndIssueByCedula(t.employee, t.business.id, { programId: program.id, cedula: "123", name: "Mala cédula", email: email(), acceptTerms: true }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
