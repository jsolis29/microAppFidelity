/**
 * Indicadores de citas (INC-06, CIT-15). Todo se cuenta con agregados SQL bajo RLS del negocio, con los
 * cortes de día en `businesses.timezone`. Definiciones (ver también `docs/modules/DEV-citas-promociones.md`):
 *  - Las citas se asignan al rango por `starts_at` (día local de inicio).
 *  - "Atendidas" = COMPLETED sin asistencia anulada; las anuladas se informan aparte.
 *  - "Visitas" = días con visita de clientes (`customer_visit_days`: cita atendida o sello el mismo día = 1)
 *    + visitas atendidas sin cliente registrado (invitados y llegadas anónimas, una por cita; CIT-RN-18).
 *  - "Recurrentes" = clientes con visitas en 2 o más días distintos dentro del rango.
 *    null (se muestra "—") si el rango tiene menos de 14 días.
 *  - Ocupación = minutos de citas PENDING/CONFIRMED/COMPLETED (sin anuladas) / minutos de turnos menos días libres.
 *  - Ingreso estimado = suma del precio copiado en cada cita atendida (precio de lista, no cobros reales). Solo con
 *    `report:read`: para el resto se omite del resultado.
 */
import { Prisma } from "@/generated/prisma/client";
import { assertPermission, can, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { AppError, errors } from "@/server/lib/errors";
import { parseInput } from "@/server/lib/validation";
import { appointmentStatsSchema } from "./schemas";
import { localDayBounds, todayIn } from "./scheduling";
import { moduleEnabled, assertModuleEnabled, myProfessionalTx } from "./service";
import { availableMinutes, noShowRate, occupancyRate, recurringInRange, RECURRING_MIN_VISIT_DAYS, statsRangeProblem, MAX_STATS_RANGE_DAYS } from "./stats";

const TOP_SERVICES = 5;
const NEXT_APPOINTMENTS = 5;

/** Cita atendida que cuenta (no anulada). */
const ATTENDED = Prisma.sql`a.status = 'COMPLETED' AND a.attendance_voided_at IS NULL`;

function professionalFilter(professionalId?: string) {
  return professionalId ? Prisma.sql`AND a.professional_id = ${professionalId}::uuid` : Prisma.empty;
}

export interface AppointmentStatusCounts {
  /** Citas no canceladas (CIT-RN-25). */
  total: number;
  pending: number;
  confirmed: number;
  /** Atendidas, sin las asistencias anuladas. */
  completed: number;
  /** Atendidas con la asistencia anulada (no cuentan como atendidas ni como visitas). */
  attendanceVoided: number;
  cancelled: number;
  noShow: number;
  /** Llegadas sin cita atendidas (incluidas en `completed`). */
  walkIns: number;
  /** Visitas atendidas sin cliente registrado (invitados y llegadas anónimas). */
  anonymousVisits: number;
}

/** Conteos por estado y, aparte, la suma del precio de lista copiado en las atendidas (solo se expone con `report:read`). */
async function statusCountsTx(
  tx: Tx,
  businessId: string,
  range: { start: Date; end: Date },
  professionalId?: string,
): Promise<{ counts: AppointmentStatusCounts; revenueCents: number }> {
  const [r] = await tx.$queryRaw<
    { total: number; pending: number; confirmed: number; completed: number; voided: number; cancelled: number; no_show: number; walk_ins: number; anonymous: number; revenue: bigint }[]
  >`
    SELECT count(*) FILTER (WHERE a.status <> 'CANCELLED')::int AS total,
           count(*) FILTER (WHERE a.status = 'PENDING')::int AS pending,
           count(*) FILTER (WHERE a.status = 'CONFIRMED')::int AS confirmed,
           count(*) FILTER (WHERE ${ATTENDED})::int AS completed,
           count(*) FILTER (WHERE a.status = 'COMPLETED' AND a.attendance_voided_at IS NOT NULL)::int AS voided,
           count(*) FILTER (WHERE a.status = 'CANCELLED')::int AS cancelled,
           count(*) FILTER (WHERE a.status = 'NO_SHOW')::int AS no_show,
           count(*) FILTER (WHERE ${ATTENDED} AND a.is_walk_in)::int AS walk_ins,
           count(*) FILTER (WHERE ${ATTENDED} AND a.profile_id IS NULL)::int AS anonymous,
           coalesce(sum(a.price_cents) FILTER (WHERE ${ATTENDED}), 0)::bigint AS revenue
      FROM appointments a
     WHERE a.business_id = ${businessId}::uuid AND a.starts_at >= ${range.start} AND a.starts_at < ${range.end}
           ${professionalFilter(professionalId)}`;
  const counts = {
    total: r?.total ?? 0,
    pending: r?.pending ?? 0,
    confirmed: r?.confirmed ?? 0,
    completed: r?.completed ?? 0,
    attendanceVoided: r?.voided ?? 0,
    cancelled: r?.cancelled ?? 0,
    noShow: r?.no_show ?? 0,
    walkIns: r?.walk_ins ?? 0,
    anonymousVisits: r?.anonymous ?? 0,
  };
  return { counts, revenueCents: Number(r?.revenue ?? 0) };
}

/** Días con visita de clientes registrados en [from, to] (fechas locales), por cliente. */
async function customerVisitDaysTx(tx: Tx, businessId: string, timezone: string, from: string, to: string, professionalId?: string) {
  // Sin filtro: la vista de días (cita o sello). Con barbero: solo los días con citas atendidas de ese barbero
  // (los sellos no tienen barbero).
  const source = professionalId
    ? Prisma.sql`
        SELECT DISTINCT v.profile_id, (v.visited_at AT TIME ZONE ${timezone})::date AS visit_date
          FROM customer_visits v
         WHERE v.business_id = ${businessId}::uuid AND v.source = 'APPOINTMENT' AND v.professional_id = ${professionalId}::uuid`
    : Prisma.sql`SELECT d.profile_id, d.visit_date FROM customer_visit_days d WHERE d.business_id = ${businessId}::uuid`;
  const [r] = await tx.$queryRaw<{ days: number; customers: number; recurring: number }[]>`
    WITH days AS (${source}),
         per_customer AS (
           SELECT profile_id, count(*) AS n FROM days
            WHERE visit_date BETWEEN ${from}::date AND ${to}::date
            GROUP BY profile_id)
    SELECT coalesce(sum(n), 0)::int AS days,
           count(*)::int AS customers,
           count(*) FILTER (WHERE n >= ${RECURRING_MIN_VISIT_DAYS})::int AS recurring
      FROM per_customer`;
  return { days: r?.days ?? 0, customers: r?.customers ?? 0, recurring: r?.recurring ?? 0 };
}

/**
 * KPIs de citas de un rango de días locales del negocio (por defecto hoy, máximo 92 días), opcionalmente de
 * un barbero. `appointment:read` (también EMPLOYEE). Módulo apagado o barbero de otro negocio → NOT_FOUND.
 */
export async function getAppointmentStats(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(appointmentStatsSchema, input ?? {});
  const showRevenue = can(actor, "report:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { timezone, currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, currency: true } });
    const today = todayIn(timezone, now);
    const from = q.from ?? q.to ?? today;
    const to = q.to ?? q.from ?? today;
    const problem = statsRangeProblem(from, to);
    if (problem) {
      const message = problem === "ORDER" ? "La fecha final debe ser igual o posterior a la inicial." : `El rango máximo es de ${MAX_STATS_RANGE_DAYS} días.`;
      throw new AppError("VALIDATION", message, { to: [message] });
    }
    const range = { start: localDayBounds(from, timezone).start, end: localDayBounds(to, timezone).end };
    const filter = professionalFilter(q.professionalId);

    if (q.professionalId) {
      const exists = await tx.professional.count({ where: { id: q.professionalId, businessId } });
      if (!exists) throw errors.notFound("El profesional");
    }

    const { counts, revenueCents } = await statusCountsTx(tx, businessId, range, q.professionalId);
    const visitDays = await customerVisitDaysTx(tx, businessId, timezone, from, to, q.professionalId);

    const perProfessional = await tx.$queryRaw<{ professional_id: string; completed: number; booked: number }[]>`
      SELECT a.professional_id,
             count(*) FILTER (WHERE ${ATTENDED})::int AS completed,
             coalesce(sum(a.duration_minutes) FILTER (WHERE a.status IN ('PENDING', 'CONFIRMED', 'COMPLETED') AND a.attendance_voided_at IS NULL), 0)::int AS booked
        FROM appointments a
       WHERE a.business_id = ${businessId}::uuid AND a.starts_at >= ${range.start} AND a.starts_at < ${range.end}
       GROUP BY a.professional_id`;
    const byId = new Map(perProfessional.map((p) => [p.professional_id, p]));

    // Barberos activos y los que tuvieron citas en el rango (para el filtro); la tabla respeta el filtro.
    const professionals = await tx.professional.findMany({
      where: { businessId, OR: [{ active: true }, { id: { in: [...byId.keys()] } }] },
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    });
    const shown = q.professionalId ? professionals.filter((p) => p.id === q.professionalId) : professionals;
    if (q.professionalId && shown.length === 0) {
      // Barbero inactivo y sin citas en el rango: igual se muestra (en cero).
      shown.push(await tx.professional.findUniqueOrThrow({ where: { id: q.professionalId }, select: { id: true, name: true, active: true } }));
    }
    const ids = shown.map((p) => p.id);
    const shifts = await tx.professionalSchedule.findMany({
      where: { businessId, professionalId: { in: ids } },
      select: { professionalId: true, weekday: true, startMinute: true, endMinute: true },
    });
    const timeOff = await tx.professionalTimeOff.findMany({
      where: { businessId, professionalId: { in: ids }, startsAt: { lt: range.end }, endsAt: { gt: range.start } },
      select: { professionalId: true, startsAt: true, endsAt: true },
    });
    const byProfessional = shown.map((p) => {
      const row = byId.get(p.id);
      const available = availableMinutes({
        from,
        to,
        timezone,
        shifts: shifts.filter((s) => s.professionalId === p.id),
        timeOff: timeOff.filter((o) => o.professionalId === p.id).map((o) => ({ start: o.startsAt, end: o.endsAt })),
      });
      const booked = row?.booked ?? 0;
      return { ...p, completed: row?.completed ?? 0, bookedMinutes: booked, availableMinutes: available, occupancy: occupancyRate(booked, available) };
    });
    const totalBooked = byProfessional.reduce((s, p) => s + p.bookedMinutes, 0);
    const totalAvailable = byProfessional.reduce((s, p) => s + p.availableMinutes, 0);

    const topServices = await tx.$queryRaw<{ service_id: string; name: string; completed: number; revenue: bigint }[]>`
      SELECT a.service_id, s.name, count(*)::int AS completed, coalesce(sum(a.price_cents), 0)::bigint AS revenue
        FROM appointments a
        JOIN catalog_services s ON s.id = a.service_id AND s.business_id = a.business_id
       WHERE a.business_id = ${businessId}::uuid AND a.starts_at >= ${range.start} AND a.starts_at < ${range.end}
             AND ${ATTENDED} ${filter}
       GROUP BY a.service_id, s.name
       ORDER BY completed DESC, revenue DESC, s.name
       LIMIT ${TOP_SERVICES}`;

    const series = await tx.$queryRaw<{ day: string; completed: number; booked: number }[]>`
      WITH days AS (SELECT generate_series(${from}::date, ${to}::date, interval '1 day')::date AS day)
      SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
             count(a.id) FILTER (WHERE ${ATTENDED})::int AS completed,
             count(a.id) FILTER (WHERE a.status <> 'CANCELLED')::int AS booked
        FROM days d
        LEFT JOIN appointments a
          ON a.business_id = ${businessId}::uuid AND a.starts_at >= ${range.start} AND a.starts_at < ${range.end}
             AND (a.starts_at AT TIME ZONE ${timezone})::date = d.day ${filter}
       GROUP BY d.day ORDER BY d.day`;

    return {
      from,
      to,
      today,
      timezone,
      currency,
      professionalId: q.professionalId ?? null,
      professionals,
      counts,
      noShowRate: noShowRate(counts.completed, counts.noShow),
      visits: {
        total: visitDays.days + counts.anonymousVisits,
        customerDays: visitDays.days,
        anonymous: counts.anonymousVisits,
        customers: visitDays.customers,
        recurringCustomers: recurringInRange(visitDays.recurring, from, to),
      },
      occupancy: { bookedMinutes: totalBooked, availableMinutes: totalAvailable, rate: occupancyRate(totalBooked, totalAvailable) },
      byProfessional,
      // Ingresos solo para quien ve reportes (OWNER, MANAGER): se omiten del resultado, no solo de la UI.
      ...(showRevenue ? { estimatedRevenueCents: revenueCents } : {}),
      topServices: topServices.map((s) => ({
        serviceId: s.service_id,
        name: s.name,
        completed: s.completed,
        ...(showRevenue ? { revenueCents: Number(s.revenue) } : {}),
      })),
      series,
    };
  });
}

/**
 * Resumen "Hoy en la agenda" para el inicio del panel. Devuelve null (sin lanzar) si el actor no puede ver
 * la agenda o el módulo está apagado: el inicio simplemente no muestra la tarjeta.
 */
export async function getAgendaTodaySummary(actor: StaffActor, businessId: string, now: Date = new Date()) {
  if (!can(actor, "appointment:read", businessId)) return null;
  return withTenant(businessId, async (tx) => {
    if (!(await moduleEnabled(tx, businessId))) return null;
    const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
    const today = todayIn(timezone, now);
    const day = localDayBounds(today, timezone);
    const { counts } = await statusCountsTx(tx, businessId, day);
    const next = await tx.appointment.findMany({
      where: { businessId, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { lt: day.end }, endsAt: { gt: now } },
      orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
      take: NEXT_APPOINTMENTS,
      select: {
        id: true,
        startsAt: true,
        status: true,
        serviceName: true,
        guestName: true,
        profile: { select: { displayName: true, anonymizedAt: true } },
        professional: { select: { name: true } },
      },
    });
    // "Mis citas de hoy" (INC-14): solo si el usuario tiene un barbero activo vinculado. Una consulta más, sin bloquear.
    const mine = await myProfessionalTx(tx, actor, businessId);
    const myToday =
      mine?.active
        ? {
            professionalId: mine.id,
            count: await tx.appointment.count({
              where: { businessId, professionalId: mine.id, startsAt: { gte: day.start, lt: day.end }, status: { not: "CANCELLED" } },
            }),
          }
        : null;
    return {
      today,
      timezone,
      counts,
      myToday,
      next: next.map((a) => ({
        id: a.id,
        startsAt: a.startsAt,
        status: a.status,
        serviceName: a.serviceName,
        professionalName: a.professional.name,
        customerName: a.profile ? (a.profile.anonymizedAt ? "Cliente eliminado" : a.profile.displayName) : (a.guestName ?? ""),
      })),
    };
  });
}
