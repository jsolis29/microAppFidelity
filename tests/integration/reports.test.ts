import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { activitySeriesSql, getDashboardStats, getReports } from "@/server/modules/reports/service";
import { createActiveProgram, createTenantWithStaff } from "../support/factories";

type Tenant = Awaited<ReturnType<typeof createTenantWithStaff>>;
const CLIENTS = 40;

/** Un negocio con sellos y canjes repartidos en ~400 días, varios justo alrededor de la medianoche local. */
async function seed(timezone: string): Promise<Tenant> {
  const t = await createTenantWithStaff();
  const b = t.business.id;
  const program = await createActiveProgram(t.owner, b, { stampsRequired: 10 });
  await withPlatform(async (tx) => {
    await tx.business.update({ where: { id: b }, data: { timezone } });
    await tx.$executeRaw`
      WITH c AS (
        INSERT INTO customers (id, email) SELECT gen_random_uuid(), 'r' || g || '-' || ${b} || '@test.local' FROM generate_series(1, ${CLIENTS}::int) g RETURNING id
      ), f AS (
        INSERT INTO customer_business_profiles (id, business_id, customer_id, display_name, terms_accepted_at, terms_version, updated_at)
        SELECT gen_random_uuid(), ${b}::uuid, c.id, 'Cliente', now(), 'v1', now() FROM c RETURNING id
      )
      INSERT INTO loyalty_cards (id, business_id, program_id, profile_id, public_code, updated_at)
      SELECT gen_random_uuid(), ${b}::uuid, ${program.id}::uuid, f.id, upper(replace(gen_random_uuid()::text, '-', '')), now() FROM f`;
    // Por tarjeta, un sello cada 9 días con desfase; los minutos caen a -1, 0 y +1 de la medianoche local.
    await tx.$executeRaw`
      INSERT INTO stamp_transactions (id, business_id, card_id, program_id, type, delta, cycle, created_at)
      SELECT gen_random_uuid(), ${b}::uuid, c.id, ${program.id}::uuid, 'STAMP', 1, 1, x.at
        FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM loyalty_cards WHERE business_id = ${b}::uuid) c,
             generate_series(0, 44) g,
             LATERAL (SELECT (date_trunc('day', now() AT TIME ZONE ${timezone}) - make_interval(days => (g * 9 + c.n % 9)::int)
                              + make_interval(mins => (c.n % 3 - 1)::int)) AT TIME ZONE ${timezone} AS at) x
       WHERE x.at <= now()`;
    await tx.$executeRaw`
      INSERT INTO rewards (id, business_id, card_id, program_id, cycle, description, status, earned_at, redeemed_at)
      SELECT gen_random_uuid(), ${b}::uuid, c.id, ${program.id}::uuid, g, 'Premio',
             (CASE WHEN g = 1 THEN 'AVAILABLE' ELSE 'REDEEMED' END)::"RewardStatus", now() - interval '410 days',
             CASE WHEN g = 1 THEN NULL ELSE now() - make_interval(days => (g * 23 + c.n % 11)::int) END
        FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM loyalty_cards WHERE business_id = ${b}::uuid) c, generate_series(1, 15) g`;
  });
  return t;
}

/** Referencia: cuenta cada periodo por separado (definición directa, lenta). El servicio debe dar lo mismo. */
async function reference(businessId: string, tz: string, days: number) {
  const unit = days > 90 ? "week" : "day";
  const rows = await withTenant(businessId, (tx) => tx.$queryRaw<{ period: Date; stamps: number; redemptions: number }[]>`
    SELECT p.period,
      (SELECT count(*)::int FROM stamp_transactions s WHERE s.business_id = ${businessId}::uuid AND s.type = 'STAMP'
         AND date_trunc(${unit}, s.created_at AT TIME ZONE ${tz}) = p.period) AS stamps,
      (SELECT count(*)::int FROM rewards r WHERE r.business_id = ${businessId}::uuid AND r.status = 'REDEEMED'
         AND date_trunc(${unit}, r.redeemed_at AT TIME ZONE ${tz}) = p.period) AS redemptions
    FROM generate_series(
      date_trunc(${unit}, (now() AT TIME ZONE ${tz}) - make_interval(days => ${days - 1})),
      date_trunc(${unit}, now() AT TIME ZONE ${tz}), ${`1 ${unit}`}::interval) AS p(period)
    ORDER BY p.period`);
  return rows.map((r) => ({ period: r.period.toISOString().slice(0, 10), stamps: r.stamps, redemptions: r.redemptions }));
}

afterAll(disconnectPrisma);

// Costa Rica (sin cambio de hora) y Santiago (el cambio de hora ocurre a medianoche).
describe.each(["America/Costa_Rica", "America/Santiago"])("series de sellos y canjes (%s)", (tz) => {
  let t: Tenant;
  beforeAll(async () => {
    t = await seed(tz);
    await seed(tz); // otro negocio con los mismos datos: no debe sumarse
  });

  it.each([7, 30, 90, 365])("reportes de %i días: cada periodo coincide con el conteo directo", async (days) => {
    const expected = await reference(t.business.id, tz, days);
    expect(expected.reduce((n, p) => n + p.stamps, 0)).toBeGreaterThan(0);
    expect((await getReports(t.owner, t.business.id, { days: String(days) })).byPeriod).toEqual(expected);
  });

  it("inicio del panel: 30 días, incluidos los que no tienen actividad", async () => {
    const { series } = await getDashboardStats(t.owner, t.business.id);
    expect(series).toHaveLength(30);
    expect(series.map(({ day, ...n }) => ({ period: day, ...n }))).toEqual(await reference(t.business.id, tz, 30));
  });
});

describe("costo de la serie", () => {
  it.each([30, 365])("con %i días no repite una subconsulta por periodo", async (days) => {
    const t = await createTenantWithStaff();
    const plan = await withTenant(t.business.id, (tx) =>
      tx.$queryRaw<{ "QUERY PLAN": string }[]>(Prisma.sql`EXPLAIN ${activitySeriesSql(t.business.id, "America/Costa_Rica", days)}`),
    );
    const text = plan.map((r) => r["QUERY PLAN"]).join("\n");
    expect(text).toContain("stamp_transactions");
    expect(text).not.toContain("SubPlan");
  });
});
