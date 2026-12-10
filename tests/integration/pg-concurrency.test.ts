import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomerActor, StaffActor } from "@/server/auth/rbac";
import { resolveCustomerActor } from "@/server/auth/session-store";
import { disconnectPrisma } from "@/server/db/client";
import { listBusinesses } from "@/server/modules/businesses/service";
import { getMyCard, joinProgram, listCards, listCustomers } from "@/server/modules/cards/service";
import { addStamp } from "@/server/modules/loyalty/service";
import { getPlatformStats, listAuditLogs, listUsers } from "@/server/modules/platform/service";
import { getDashboardStats, getReports } from "@/server/modules/reports/service";
import { listStaff } from "@/server/modules/staff/service";
import { actorFor, createActiveProgram, createTenantWithStaff, createTestUser, ctx, key } from "../support/factories";

/**
 * pg avisa (y en pg@9 dejará de aceptar) consultas lanzadas mientras el mismo cliente ya tiene
 * otras en curso: "Calling client.query() when the client is already executing a query".
 * Dentro de una transacción todas las consultas van por un solo cliente, así que deben ir en serie.
 * Node muestra ese aviso una sola vez por proceso; aquí se cuenta cada superposición por llamada.
 */
let overlaps = 0;
const originalQuery = pg.Client.prototype.query;

function countOverlaps<T extends (...a: never[]) => unknown>(fn: T): T {
  return function (this: { _queryQueue?: unknown[]; _activeQuery?: unknown }, ...args: never[]) {
    // Más estricto que pg (que solo mira la cola): cualquier consulta lanzada con otra en curso.
    if (this._activeQuery || (this._queryQueue?.length ?? 0) > 0) overlaps++;
    return fn.apply(this, args);
  } as unknown as T;
}

async function overlapsDuring(run: () => Promise<unknown>) {
  overlaps = 0;
  await run();
  return overlaps;
}

describe("Consultas en serie dentro de transacciones (pg)", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let admin: StaffActor;
  let customer: CustomerActor;
  let cardId: string;

  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Café Serie" });
    admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    const program = await createActiveProgram(t.owner, t.business.id, { stampsRequired: 2 });
    const joined = await joinProgram(t.business.slug, program.id, { name: "Cliente Serie", email: `serie-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
    if (joined.status !== "SESSION_CREATED") throw new Error("se esperaba una sesión nueva");
    cardId = joined.cardId;
    customer = (await resolveCustomerActor(joined.session.token))!;
    await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    pg.Client.prototype.query = countOverlaps(originalQuery) as typeof originalQuery;
  });

  afterAll(async () => {
    pg.Client.prototype.query = originalQuery;
    await disconnectPrisma();
  });

  it("tarjeta del cliente (con include anidados)", async () => {
    expect(await overlapsDuring(() => getMyCard(customer, cardId))).toBe(0);
  });

  it("panel del negocio: inicio, reportes, clientes, tarjetas y equipo", async () => {
    expect(await overlapsDuring(() => getDashboardStats(t.owner, t.business.id))).toBe(0);
    expect(await overlapsDuring(() => getReports(t.owner, t.business.id, { days: "30" }))).toBe(0);
    expect(await overlapsDuring(() => listCustomers(t.owner, t.business.id, {}))).toBe(0);
    expect(await overlapsDuring(() => listCards(t.owner, t.business.id, {}))).toBe(0);
    expect(await overlapsDuring(() => listStaff(t.owner, t.business.id))).toBe(0);
  });

  it("administración: negocios, usuarios, estadísticas y auditoría", async () => {
    expect(await overlapsDuring(() => listBusinesses(admin, {}))).toBe(0);
    expect(await overlapsDuring(() => listUsers(admin, {}))).toBe(0);
    expect(await overlapsDuring(() => getPlatformStats(admin))).toBe(0);
    expect(await overlapsDuring(() => listAuditLogs(admin, {}))).toBe(0);
  });
});
