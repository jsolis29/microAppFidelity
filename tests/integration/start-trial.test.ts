import { afterAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform } from "@/server/db/tenant";
import { startFreeTrial } from "@/server/modules/businesses/service";
import { createProgram } from "@/server/modules/programs/service";
import { actorFor, key } from "../support/factories";

afterAll(disconnectPrisma);

const email = () => `dueno-${key().slice(2, 12)}@test.local`;
/** IP propia por llamada: el alta está limitada por IP (5/hora). */
const web = () => ({ ip: `trial-${key().slice(2, 12)}`, userAgent: "vitest" });

const base = (over: Record<string, unknown> = {}) => ({
  businessName: "Café Nuevo",
  category: "BARBERSHOP",
  ownerName: "Ana Dueña",
  email: email(),
  password: "contraseña-segura-123",
  phone: "+50688887777",
  acceptTerms: "on",
  ...over,
});

describe("prueba gratuita self-service", () => {
  it("crea el negocio con prueba activa, dueño OWNER y solo fidelización (citas apagadas)", async () => {
    const mail = email();
    const r = await startFreeTrial(base({ email: mail }), web());
    expect(r.token).toBeTruthy();
    expect(r.slug).toMatch(/^cafe-nuevo/);

    const business = await withPlatform((tx) =>
      tx.business.findUniqueOrThrow({ where: { slug: r.slug }, include: { settings: true, memberships: { include: { user: true } } } }),
    );
    expect(business.trialEndsAt).toBeInstanceOf(Date);
    // Aunque la categoría sea BARBERSHOP, las citas quedan explícitamente apagadas: solo fidelización.
    expect(business.settings?.appointmentsEnabled).toBe(false);
    expect(business.memberships).toHaveLength(1);
    const membership = business.memberships[0]!;
    expect(membership).toMatchObject({ role: "OWNER", status: "ACTIVE" });
    expect(membership.user.email).toBe(mail);

    // El dueño ya opera su panel: la fidelización está activa (puede crear un programa de sellos).
    const actor = await actorFor(membership.user.id);
    const program = await createProgram(actor, business.id, { name: "Café gratis", stampsRequired: 9, rewardDescription: "un café", status: "ACTIVE" }, {});
    expect(program.id).toBeTruthy();
  });

  it("genera un slug único si el nombre ya existe", async () => {
    const r1 = await startFreeTrial(base({ businessName: "Barbería Central", email: email() }), web());
    const r2 = await startFreeTrial(base({ businessName: "Barbería Central", email: email() }), web());
    expect(r1.slug).not.toBe(r2.slug);
  });

  it("rechaza un correo que ya tiene cuenta (CONFLICT)", async () => {
    const mail = email();
    await startFreeTrial(base({ email: mail }), web());
    await expect(startFreeTrial(base({ email: mail }), web())).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("valida contraseña corta, términos sin aceptar y nombre faltante", async () => {
    await expect(startFreeTrial(base({ email: email(), password: "123" }), web())).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(startFreeTrial(base({ email: email(), acceptTerms: undefined }), web())).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(startFreeTrial(base({ email: email(), businessName: "" }), web())).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("limita las altas por IP (evita creación masiva de negocios)", async () => {
    const sameIp = web();
    for (let i = 0; i < 5; i++) await startFreeTrial(base({ email: email() }), sameIp);
    await expect(startFreeTrial(base({ email: email() }), sameIp)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
