import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { anonymizeCustomer, joinProgram, listCustomers } from "@/server/modules/cards/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

/** Alta en un programa (QR) con cédula; IP y correo distintos por llamada para no toparse con el límite de frecuencia. */
function join(slug: string, programId: string, ced: string, email = `c-${key().slice(2, 12)}@test.local`) {
  return joinProgram(slug, programId, { cedula: ced, name: "Cliente Cédula", email, acceptTerms: "on" }, { ...ctx, ip: key() }, null);
}

function profileByEmail(businessId: string, email: string) {
  return withTenant(businessId, (tx) => tx.customerBusinessProfile.findFirstOrThrow({ where: { customer: { email } } }));
}

describe("Cédula del cliente: identificador por negocio", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let programId: string;

  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Negocio Cédula" });
    programId = (await createActiveProgram(t.owner, t.business.id)).id;
  });

  it("guarda la cédula normalizada (solo dígitos) y permite buscar por ella", async () => {
    const email = `norm-${key().slice(2, 10)}@test.local`;
    const r = await join(t.business.slug, programId, "1-1489-0565", email);
    expect(r.status).toBe("SESSION_CREATED");

    const prof = await profileByEmail(t.business.id, email);
    expect(prof.cedula).toBe("114890565");

    const found = await listCustomers(t.owner, t.business.id, { q: "114890565" });
    expect(found.items.some((p) => p.id === prof.id)).toBe(true);
  });

  it("rechaza (VALIDATION) una cédula ya usada por otro cliente del mismo negocio", async () => {
    const ced = cedula();
    await join(t.business.slug, programId, ced);
    await expect(join(t.business.slug, programId, ced)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("la misma cédula puede existir en otro negocio (única por negocio, no global)", async () => {
    const ced = cedula();
    const t2 = await createTenantWithStaff({ name: "Otro Negocio" });
    const p2 = (await createActiveProgram(t2.owner, t2.business.id)).id;
    await join(t.business.slug, programId, ced);
    const r2 = await join(t2.business.slug, p2, ced);
    expect(r2.status).toBe("SESSION_CREATED");
  });

  it("anonimizar borra la cédula y la libera para reutilizarla", async () => {
    const ced = cedula();
    const email = `anon-${key().slice(2, 10)}@test.local`;
    await join(t.business.slug, programId, ced, email);
    const prof = await profileByEmail(t.business.id, email);

    await anonymizeCustomer(t.owner, t.business.id, prof.id, ctx);
    const after = await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: prof.id } }));
    expect(after.cedula).toBeNull();

    // La cédula liberada puede volver a usarse para otro cliente del mismo negocio.
    const reuse = await join(t.business.slug, programId, ced);
    expect(reuse.status).toBe("SESSION_CREATED");
  });
});
