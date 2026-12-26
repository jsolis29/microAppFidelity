/** Citas recurrentes: vista previa, creación (la llama `createAppointment`) y cancelación de "esta y las siguientes". */
import { randomUUID } from "node:crypto";
import type { AppointmentStatus } from "@/generated/prisma/client";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { ACTIVE_APPOINTMENT_STATUSES, isActiveAppointment } from "./appointments";
import { loadBookable, recordEvent } from "./agenda-service";
import { planSeries, seriesDates, type SeriesPlan } from "./recurrence";
import { cancelAppointmentSchema, seriesPreviewSchema } from "./schemas";
import { localDayBounds, utcToZoned } from "./scheduling";
import { assertModuleEnabled } from "./service";
import { businessTimezone, busyIntervals, lockAppointment } from "./tx-helpers";

/** Una sola consulta por tabla para todo el rango (hasta 53 fechas). */
export async function planSeriesTx(
  tx: Tx,
  a: { businessId: string; professionalId: string; durationMinutes: number; startsAt: Date; everyWeeks: number; months: number; now: Date },
): Promise<SeriesPlan & { dates: string[] }> {
  const timezone = await businessTimezone(tx, a.businessId);
  const first = utcToZoned(a.startsAt, timezone);
  const dates = seriesDates(first.date, a.everyWeeks, a.months);
  const range = { start: localDayBounds(dates[0]!, timezone).start, end: localDayBounds(dates.at(-1)!, timezone).end };
  const shifts = await tx.professionalSchedule.findMany({ where: { professionalId: a.professionalId, businessId: a.businessId }, select: { weekday: true, startMinute: true, endMinute: true } });
  const off = await tx.professionalTimeOff.findMany({
    where: { professionalId: a.professionalId, businessId: a.businessId, startsAt: { lt: range.end }, endsAt: { gt: range.start } },
    select: { startsAt: true, endsAt: true },
  });
  const busy = await busyIntervals(tx, a.businessId, a.professionalId, range);
  const plan = planSeries({ dates, minuteOfDay: first.minute, timezone, durationMinutes: a.durationMinutes, shifts, timeOff: off.map((o) => ({ start: o.startsAt, end: o.endsAt })), busy, now: a.now });
  return { ...plan, dates };
}

/** Qué se va a crear y qué fechas se omiten, antes de guardar. No escribe nada. */
export async function previewAppointmentSeries(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const q = parseInput(seriesPreviewSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { professional, service } = await loadBookable(tx, businessId, q.professionalId, q.serviceId);
    const plan = await planSeriesTx(tx, { businessId, professionalId: professional.id, durationMinutes: service.durationMinutes, startsAt: q.startsAt, everyWeeks: q.repeatWeeks, months: q.repeatMonths, now });
    return { count: plan.starts.length, skipped: plan.skipped, lastDate: plan.dates.at(-1)! };
  });
}

/**
 * Comprueba que lo que se omite es lo que la pantalla mostró: si otra persona agendó mientras tanto, se responde
 * CONFLICT en vez de dejar al cliente sin una cita que se le prometió.
 */
export function assertSkippedAcknowledged(plan: SeriesPlan, acknowledged: readonly string[]) {
  const seen = new Set(acknowledged);
  if (plan.skipped.some((s) => !seen.has(s.date))) {
    const message = "Cambió la disponibilidad de algunas fechas. Elige la hora otra vez y revisa las que se omiten.";
    throw new AppError("CONFLICT", message, { startsAt: [message] });
  }
}

export interface SeriesAppointmentData {
  professionalId: string;
  serviceId: string;
  profileId: string | null;
  guestName: string | null;
  guestPhone: string | null;
  serviceName: string;
  durationMinutes: number;
  priceCents: number | null;
  notes: string | null;
  status: AppointmentStatus;
}

/** Crea la serie y todas sus citas. El barbero ya está bloqueado y el plan, revisado. Devuelve la primera cita. */
export async function createSeriesTx(
  tx: Tx,
  actor: StaffActor,
  a: { businessId: string; everyWeeks: number; plan: SeriesPlan & { dates: string[] }; appointment: SeriesAppointmentData; professionalName: string | null },
  ctx: RequestContext,
) {
  const { businessId, plan } = a;
  const series = await tx.appointmentSeries.create({
    data: { businessId, everyWeeks: a.everyWeeks, startsOn: new Date(`${plan.dates[0]!}T00:00:00Z`), endsOn: new Date(`${plan.dates.at(-1)!}T00:00:00Z`), createdById: actor.userId },
  });
  const rows = plan.starts.map((startsAt) => ({
    id: randomUUID(),
    businessId,
    ...a.appointment,
    startsAt,
    endsAt: new Date(startsAt.getTime() + a.appointment.durationMinutes * 60_000),
    createdById: actor.userId,
    seriesId: series.id,
  }));
  await tx.appointment.createMany({ data: rows });
  await tx.appointmentEvent.createMany({
    data: rows.map((r) => ({
      businessId,
      appointmentId: r.id,
      type: "CREATED" as const,
      toStatus: r.status,
      actorId: actor.userId,
      actorName: actor.name.slice(0, 120),
      data: { startsAt: r.startsAt.toISOString(), professionalName: a.professionalName, serviceName: r.serviceName, series: true },
    })),
  });
  await audit(tx, actor, {
    businessId,
    action: "appointment.series_created",
    entityType: "appointment_series",
    entityId: series.id,
    metadata: { professionalId: a.appointment.professionalId, serviceId: a.appointment.serviceId, everyWeeks: a.everyWeeks, count: rows.length, skipped: plan.skipped.length, guest: !a.appointment.profileId },
    ip: ctx.ip,
  });
  return tx.appointment.findUniqueOrThrow({ where: { id: rows[0]!.id } });
}

/** Cancela esta cita y las siguientes activas de su serie. Las anteriores y las ya atendidas no cambian. */
export async function cancelAppointmentSeries(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  const { reason, expectedStatus, expectedStartsAt } = parseInput(cancelAppointmentSchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const from = await lockAppointment(tx, businessId, id);
    if (!from.seriesId) throw errors.precondition("Esta cita no se repite.");
    if ((expectedStatus && expectedStatus !== from.status) || (expectedStartsAt && expectedStartsAt.getTime() !== from.startsAt.getTime())) {
      throw new AppError("CONFLICT", "La cita cambió, recarga la agenda.");
    }
    if (!isActiveAppointment(from.status)) throw errors.precondition("La cita no está en un estado que permita este cambio.");
    // Bloqueo en orden de inicio: dos cancelaciones a la vez avanzan en el mismo sentido y no se bloquean entre sí.
    await tx.$queryRaw`
      SELECT id FROM appointments
      WHERE series_id = ${from.seriesId}::uuid AND business_id = ${businessId}::uuid AND starts_at >= ${from.startsAt}
      ORDER BY starts_at, id FOR UPDATE`;
    const targets = await tx.appointment.findMany({
      where: { businessId, seriesId: from.seriesId, startsAt: { gte: from.startsAt }, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] } },
      select: { id: true, status: true },
    });
    await tx.appointment.updateMany({ where: { businessId, id: { in: targets.map((x) => x.id) } }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason ?? null } });
    for (const x of targets) {
      await recordEvent(tx, actor, { businessId, appointmentId: x.id, type: "CANCELLED", from: x.status, to: "CANCELLED", data: { series: true, ...(reason ? { reason } : {}) } });
    }
    await audit(tx, actor, {
      businessId,
      action: "appointment.series_cancelled",
      entityType: "appointment_series",
      entityId: from.seriesId,
      metadata: { fromAppointmentId: id, count: targets.length, withReason: Boolean(reason) },
      ip: ctx.ip,
    });
    return { cancelled: targets.length };
  });
}

/** Datos de la serie para la ficha de la cita. */
export async function seriesInfoTx(tx: Tx, businessId: string, a: { seriesId: string | null; startsAt: Date }) {
  if (!a.seriesId) return null;
  const s = await tx.appointmentSeries.findFirstOrThrow({ where: { id: a.seriesId, businessId } });
  const activeFromHere = await tx.appointment.count({ where: { businessId, seriesId: s.id, startsAt: { gte: a.startsAt }, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] } } });
  return { everyWeeks: s.everyWeeks, endsOn: s.endsOn.toISOString().slice(0, 10), activeFromHere };
}
