import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant } from "@/server/db/tenant";
import { parseInput } from "@/server/lib/validation";

const rangeSchema = z.object({
  days: z.coerce.number().int().refine((d) => [7, 30, 90, 365].includes(d), "Rango inválido.").default(30),
});

type SeriesRow = { period: Date; stamps: number; redemptions: number };

/**
 * Sellos y canjes por día o semana local del negocio, con los periodos vacíos en cero.
 * Cada tabla se lee y se agrupa UNA vez. No volver a contar con una subconsulta por periodo: relee todos los
 * sellos del negocio por cada día (con 120.000 sellos, varios segundos).
 */
export function activitySeriesSql(businessId: string, tz: string, days: number): Prisma.Sql {
  const unit = days > 90 ? "week" : "day";
  // Solo acota la lectura para usar el índice por fecha: 8 días de margen cubren el inicio de la semana y los cambios
  // de hora. Lo que sobra no coincide con ningún periodo y el JOIN lo descarta.
  const since = new Date(Date.now() - (days + 8) * 86_400_000);
  return Prisma.sql`
    WITH periods AS (
      SELECT generate_series(
        date_trunc(${unit}, (now() AT TIME ZONE ${tz}) - make_interval(days => ${days - 1})),
        date_trunc(${unit}, now() AT TIME ZONE ${tz}),
        ${`1 ${unit}`}::interval) AS period
    ), stamps AS (
      SELECT date_trunc(${unit}, created_at AT TIME ZONE ${tz}) AS period, count(*)::int AS n
        FROM stamp_transactions
       WHERE business_id = ${businessId}::uuid AND type = 'STAMP' AND created_at >= ${since}
       GROUP BY 1
    ), redemptions AS (
      SELECT date_trunc(${unit}, redeemed_at AT TIME ZONE ${tz}) AS period, count(*)::int AS n
        FROM rewards
       WHERE business_id = ${businessId}::uuid AND status = 'REDEEMED' AND redeemed_at >= ${since}
       GROUP BY 1
    )
    SELECT p.period, coalesce(s.n, 0) AS stamps, coalesce(r.n, 0) AS redemptions
      FROM periods p
      LEFT JOIN stamps s ON s.period = p.period
      LEFT JOIN redemptions r ON r.period = p.period
     ORDER BY p.period`;
}

/** Métricas del panel principal del negocio. Todas las consultas corren bajo RLS del negocio. */
export async function getDashboardStats(actor: StaffActor, businessId: string) {
  assertPermission(actor, "card:read", businessId);
  return withTenant(businessId, async (tx) => {
    const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
    const tz = business.timezone;
    const [customers, activeCards, stamps, available, redeemed, recurring, series, recent] = await Promise.all([
      tx.customerBusinessProfile.count({ where: { businessId, anonymizedAt: null } }),
      tx.loyaltyCard.count({ where: { businessId, status: "ACTIVE" } }),
      tx.stampTransaction.count({ where: { businessId, type: "STAMP" } }),
      tx.reward.count({ where: { businessId, status: "AVAILABLE" } }),
      tx.reward.count({ where: { businessId, status: "REDEEMED" } }),
      // Clientes recurrentes: sellos en 2 o más días distintos en los últimos 90 días.
      tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT c.profile_id FROM stamp_transactions s JOIN loyalty_cards c ON c.id = s.card_id
          WHERE s.business_id = ${businessId}::uuid AND s.type = 'STAMP' AND s.created_at > now() - interval '90 days'
          GROUP BY c.profile_id HAVING count(DISTINCT (s.created_at AT TIME ZONE ${tz})::date) >= 2
        ) r`,
      tx.$queryRaw<SeriesRow[]>(activitySeriesSql(businessId, tz, 30)),
      tx.stampTransaction.findMany({
        where: { businessId, type: { in: ["STAMP", "ADJUSTMENT"] } },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: {
          performedBy: { select: { name: true } },
          card: { select: { id: true, profile: { select: { id: true, displayName: true } }, program: { select: { name: true } } } },
        },
      }),
    ]);
    return {
      customers,
      activeCards,
      stamps,
      rewardsAvailable: available,
      rewardsRedeemed: redeemed,
      recurringCustomers: recurring[0]?.n ?? 0,
      series: series.map((s) => ({ day: s.period.toISOString().slice(0, 10), stamps: s.stamps, redemptions: s.redemptions })),
      recent,
    };
  });
}

export async function getReports(actor: StaffActor, businessId: string, query: unknown) {
  assertPermission(actor, "report:read", businessId);
  const { days } = parseInput(rangeSchema, query);
  return withTenant(businessId, async (tx) => {
    const { timezone: tz } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
    const since = new Date(Date.now() - days * 86_400_000);
    const [byPeriod, programs, employees, completed, recurring, newCustomers] = await Promise.all([
      tx.$queryRaw<SeriesRow[]>(activitySeriesSql(businessId, tz, days)),
      tx.$queryRaw<{ id: string; name: string; cards: number; stamps: number; redemptions: number }[]>`
        SELECT p.id, p.name,
          (SELECT count(*)::int FROM loyalty_cards c WHERE c.program_id = p.id) AS cards,
          (SELECT count(*)::int FROM stamp_transactions s WHERE s.program_id = p.id AND s.type = 'STAMP' AND s.created_at >= ${since}) AS stamps,
          (SELECT count(*)::int FROM rewards r WHERE r.program_id = p.id AND r.status = 'REDEEMED' AND r.redeemed_at >= ${since}) AS redemptions
        FROM loyalty_programs p WHERE p.business_id = ${businessId}::uuid AND p.status <> 'ARCHIVED'
        ORDER BY stamps DESC, p.name`,
      tx.$queryRaw<{ user_id: string; name: string; stamps: number; redemptions: number; last_activity: Date | null }[]>`
        SELECT u.id AS user_id, u.name,
          (SELECT count(*)::int FROM stamp_transactions s WHERE s.business_id = ${businessId}::uuid AND s.performed_by_id = u.id AND s.type = 'STAMP' AND s.created_at >= ${since}) AS stamps,
          (SELECT count(*)::int FROM rewards r WHERE r.business_id = ${businessId}::uuid AND r.redeemed_by_id = u.id AND r.redeemed_at >= ${since}) AS redemptions,
          (SELECT max(s.created_at) FROM stamp_transactions s WHERE s.business_id = ${businessId}::uuid AND s.performed_by_id = u.id) AS last_activity
        FROM business_memberships m JOIN users u ON u.id = m.user_id
        WHERE m.business_id = ${businessId}::uuid
        ORDER BY stamps DESC, u.name`,
      tx.reward.count({ where: { businessId, earnedAt: { gte: since } } }),
      tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT c.profile_id FROM stamp_transactions s JOIN loyalty_cards c ON c.id = s.card_id
          WHERE s.business_id = ${businessId}::uuid AND s.type = 'STAMP' AND s.created_at >= ${since}
          GROUP BY c.profile_id HAVING count(DISTINCT (s.created_at AT TIME ZONE ${tz})::date) >= 2
        ) r`,
      tx.customerBusinessProfile.count({ where: { businessId, createdAt: { gte: since } } }),
    ]);
    return {
      days,
      byPeriod: byPeriod.map((p) => ({ period: p.period.toISOString().slice(0, 10), stamps: p.stamps, redemptions: p.redemptions })),
      programs,
      employees,
      completedCards: completed,
      recurringCustomers: recurring[0]?.n ?? 0,
      newCustomers,
    };
  });
}
