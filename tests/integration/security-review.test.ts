/** Regresiones de la revisión de seguridad del 2026-12-15 (ver PROGRESS.md). */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const web = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => web.headers, cookies: async () => ({ get: () => undefined }) }));

import { GET as appleGet } from "@/app/api/wallet/apple/v1/[...path]/route";
import { resolveCustomerActor } from "@/server/auth/session-store";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { testOutbox } from "@/server/email";
import { loginStaff, requestStaffPasswordReset, resetStaffPassword } from "@/server/modules/auth/service";
import { anonymizeCustomer, exportCustomerData, getCustomerDetail, joinProgram } from "@/server/modules/cards/service";
import { inviteStaff, listStaff, revokeInvitation } from "@/server/modules/staff/service";
import { requestContext } from "@/server/web/session";
import { actorFor, addMember, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key, TEST_PASSWORD } from "../support/factories";

afterAll(disconnectPrisma);
const id = () => key().slice(2, 12);
const codeOf = (p: Promise<unknown>) => p.then(() => "OK", (e: { code: string }) => e.code);

describe("IP del visitante", () => {
  it("cambiar el X-Forwarded-For que envía el visitante no esquiva el límite por IP", async () => {
    const results: string[] = [];
    for (let i = 0; i < 31; i++) {
      web.headers = new Headers({ "x-forwarded-for": `203.0.113.${i + 1}, 198.51.100.71` });
      results.push(await codeOf(loginStaff({ email: `nadie-${id()}@test.local`, password: "x" }, await requestContext())));
    }
    expect(results.slice(0, 30)).toEqual(Array(30).fill("UNAUTHENTICATED"));
    expect(results[30]).toBe("RATE_LIMITED");
  });

  it("el servicio web de Apple limita por la misma IP", async () => {
    await appleGet(new Request("http://localhost/api/wallet/apple/v1/x", { headers: { "x-forwarded-for": "203.0.113.200, 198.51.100.72" } }), {
      params: Promise.resolve({ path: ["x"] }),
    });
    const keys = await prismaBase().rateLimitBucket.findMany({ where: { key: { in: ["apple-ws:203.0.113.200", "apple-ws:198.51.100.72"] } } });
    expect(keys.map((k) => k.key)).toEqual(["apple-ws:198.51.100.72"]);
  });
});

describe("login", () => {
  it("los intentos de otra conexión no bloquean a la dueña de la cuenta", async () => {
    const u = await createTestUser();
    const attacker = { ip: "198.51.100.80" };
    for (let i = 0; i < 10; i++) expect(await codeOf(loginStaff({ email: u.email, password: "mala" }, attacker))).toBe("UNAUTHENTICATED");
    expect(await codeOf(loginStaff({ email: u.email, password: TEST_PASSWORD }, attacker))).toBe("RATE_LIMITED");
    expect(await codeOf(loginStaff({ email: u.email, password: TEST_PASSWORD }, { ip: "198.51.100.81" }))).toBe("OK");
  });

  it("un ataque repartido entre conexiones sí tiene un tope por correo", async () => {
    const email = `repartido-${id()}@test.local`;
    await prismaBase().rateLimitBucket.create({ data: { key: `login:email:${email}`, windowStart: new Date(), count: 100 } });
    expect(await codeOf(loginStaff({ email, password: "x" }, { ip: "198.51.100.82" }))).toBe("RATE_LIMITED");
  });
});

describe("recuperar contraseña", () => {
  beforeEach(() => void (testOutbox.length = 0));
  it("al cambiarla, los demás enlaces pedidos dejan de servir", async () => {
    const u = await createTestUser();
    const c = { ip: `reset-${id()}` };
    await requestStaffPasswordReset({ email: u.email }, c);
    await requestStaffPasswordReset({ email: u.email }, c);
    const [old, latest] = testOutbox.map((m) => /recuperar\/([\w-]+)/.exec(m.text)![1]!);
    const use = (token: string, password: string) => codeOf(resetStaffPassword({ token, password, confirm: password }, c));
    expect(await use(latest!, "clave-nueva-001")).toBe("OK");
    expect(await use(old!, "clave-ajena-002")).toBe("PRECONDITION_FAILED");
    expect(await codeOf(loginStaff({ email: u.email, password: "clave-nueva-001" }, c))).toBe("OK");
  });
});

describe("cliente con datos eliminados", () => {
  it("el negocio ya no ve su correo y el registro público no revela la eliminación; su dueño sí lo sabe", async () => {
    const t = await createTenantWithStaff();
    const p = await createActiveProgram(t.owner, t.business.id);
    const join = (email: string, actor: Parameters<typeof joinProgram>[4] = null) =>
      joinProgram(t.business.slug, p.id, { name: "Ana Prueba", email, acceptTerms: "on" }, { ip: `join-${id()}` }, actor);
    const [gone, normal] = [`ana-${id()}@test.local`, `luz-${id()}@test.local`];
    const first = await join(gone);
    await join(normal);
    const profile = await withTenant(t.business.id, (tx) => tx.customerBusinessProfile.findFirstOrThrow({ where: { customer: { email: gone } } }));
    expect((await exportCustomerData(t.owner, t.business.id, profile.id, ctx)).profile.email).toBe(gone);
    await anonymizeCustomer(t.owner, t.business.id, profile.id, ctx);

    expect(JSON.stringify(await exportCustomerData(t.owner, t.business.id, profile.id, ctx))).not.toContain(gone);
    expect(JSON.stringify(await getCustomerDetail(t.owner, t.business.id, profile.id))).not.toContain(gone);

    if (first.status !== "SESSION_CREATED") throw new Error("se esperaba una sesión");
    const self = await resolveCustomerActor(first.session.token);
    await expect(join(gone, self)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await join(gone)).toEqual(await join(normal)); // a un desconocido se le responde lo mismo
    const cards = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findMany({ where: { profileId: profile.id } }));
    expect(cards.map((c) => c.status)).toEqual(["REVOKED"]); // no se emite otra tarjeta
  });
});

describe("invitaciones", () => {
  it("un administrador no cancela ni reemplaza la invitación de un rol que no puede asignar", async () => {
    const t = await createTenantWithStaff();
    const user = await createTestUser();
    await addMember(t.business.id, user.id, "MANAGER");
    const manager = await actorFor(user.id);
    const [boss, worker] = [`jefa-${id()}@test.local`, `caja-${id()}@test.local`];
    await inviteStaff(t.owner, t.business.id, { email: boss, role: "MANAGER" }, ctx);
    await inviteStaff(t.owner, t.business.id, { email: worker, role: "EMPLOYEE" }, ctx);
    const pending = async () => (await listStaff(t.owner, t.business.id)).invitations;
    const idOf = async (email: string) => (await pending()).find((i) => i.email === email)!.id;

    await expect(revokeInvitation(manager, t.business.id, await idOf(boss), ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(inviteStaff(manager, t.business.id, { email: boss, role: "EMPLOYEE" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await pending()).find((i) => i.email === boss)?.role).toBe("MANAGER");

    await inviteStaff(manager, t.business.id, { email: worker, role: "EMPLOYEE" }, ctx); // reenviar la de un empleado sí puede
    await revokeInvitation(manager, t.business.id, await idOf(worker), ctx);
    await revokeInvitation(t.owner, t.business.id, await idOf(boss), ctx);
    expect(await pending()).toEqual([]);
  });
});
