import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { testOutbox } from "@/server/email";
import { requestCustomerLoginLink, requestStaffPasswordReset } from "@/server/modules/auth/service";
import { createBusiness } from "@/server/modules/businesses/service";
import { joinProgram } from "@/server/modules/cards/service";
import { inviteStaff } from "@/server/modules/staff/service";
import { actorFor, cedula, createActiveProgram, createTenantWithStaff, createTestUser, key } from "../support/factories";

/** El proveedor de correo rechaza el envío (p. ej. IP no autorizada). */
const breakEmail = () =>
  vi.spyOn(testOutbox, "push").mockImplementation(() => {
    throw new Error("525 5.7.1 Unauthorized IP address");
  });
const id = () => key().slice(2, 12);
const ctx = () => ({ ip: `mail-${id()}`, userAgent: "vitest" });
const businessInput = (email: string) => ({
  name: `Correo ${id()}`, country: "CR", timezone: "America/Costa_Rica", currency: "CRC",
  primaryColor: "#111827", secondaryColor: "#F59E0B", ownerEmail: email,
});

afterEach(() => vi.restoreAllMocks());
afterAll(disconnectPrisma);

describe("cuando el correo falla", () => {
  it("crear un negocio no falla: se guarda una vez, con su invitación, y avisa que no salió", async () => {
    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    breakEmail();
    const input = businessInput(`o-${id()}@test.local`);
    const b = await createBusiness(admin, input, ctx());
    expect(b.invitationSent).toBe(false);
    const saved = await withPlatform((tx) => tx.business.findMany({ where: { name: input.name }, include: { invitations: true } }));
    expect(saved).toHaveLength(1);
    expect(saved[0]!.invitations).toMatchObject([{ email: input.ownerEmail, role: "OWNER", acceptedAt: null, revokedAt: null }]);

    // Al volver el correo, se reenvía desde la ficha.
    vi.restoreAllMocks();
    expect(await inviteStaff(admin, b.id, { email: input.ownerEmail, role: "OWNER" }, ctx())).toEqual({ emailSent: true });
    expect(testOutbox.at(-1)?.to).toBe(input.ownerEmail);
  });

  it("con el correo funcionando, informa que la invitación salió", async () => {
    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    expect((await createBusiness(admin, businessInput(`o-${id()}@test.local`), ctx())).invitationSent).toBe(true);
  });

  it("invitar al equipo guarda la invitación y avisa", async () => {
    const t = await createTenantWithStaff();
    breakEmail();
    const email = `e-${id()}@test.local`;
    expect(await inviteStaff(t.owner, t.business.id, { email, role: "EMPLOYEE" }, ctx())).toEqual({ emailSent: false });
    expect(await withTenant(t.business.id, (tx) => tx.invitation.count({ where: { email } }))).toBe(1);
  });

  it("recuperar acceso responde igual exista o no la cuenta", async () => {
    const user = await createTestUser();
    const push = breakEmail();
    await expect(requestStaffPasswordReset({ email: user.email }, ctx())).resolves.toBeUndefined();
    expect(push).toHaveBeenCalledTimes(1); // de verdad intentó enviar
    await expect(requestStaffPasswordReset({ email: `nadie-${id()}@test.local` }, ctx())).resolves.toBeUndefined();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("el enlace de acceso del cliente también responde igual; el alta no dice que lo envió", async () => {
    const t = await createTenantWithStaff();
    const program = await createActiveProgram(t.owner, t.business.id);
    const email = `c-${id()}@test.local`;
    await withPlatform((tx) => tx.customer.create({ data: { email } }));
    const push = breakEmail();
    await expect(requestCustomerLoginLink({ email }, ctx())).resolves.toBeUndefined();
    expect(push).toHaveBeenCalledTimes(1);
    await expect(requestCustomerLoginLink({ email: `nadie-${id()}@test.local` }, ctx())).resolves.toBeUndefined();
    await expect(joinProgram(t.business.slug, program.id, { cedula: cedula(), name: "Ana", email, acceptTerms: true }, ctx(), null)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("no pudimos enviarte el correo"),
    });
  });
});
