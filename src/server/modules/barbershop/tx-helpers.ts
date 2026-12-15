/**
 * Piezas compartidas por los servicios de horarios y de citas. Todas reciben la transacción del
 * llamador (ya dentro de withTenant): no autorizan ni abren transacciones.
 */
import type { Appointment, Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/server/db/tenant";
import { errors } from "@/server/lib/errors";
import { ACTIVE_APPOINTMENT_STATUSES, SLOT_BLOCKING_STATUSES } from "./appointments";
import { availableSlots, localDayBounds, utcToZoned, weekdayOf, type Interval } from "./scheduling";

/** Bloquea la fila del barbero: serializa ediciones concurrentes de su horario. */
export async function lockProfessional(tx: Tx, businessId: string, professionalId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM professionals WHERE id = ${professionalId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound("El profesional");
}

/**
 * Bloquea la cita (FOR UPDATE) para serializar cambios de estado, reprogramaciones y su sello.
 * Orden de bloqueo fijo: cita → (programa, solo al emitir tarjeta) → tarjeta. Los caminos de caja
 * (sellar, canjear, ajustar) solo bloquean la tarjeta, así que no hay ciclos.
 */
export async function lockAppointment(tx: Tx, businessId: string, appointmentId: string): Promise<Appointment> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM appointments WHERE id = ${appointmentId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound("La cita");
  return tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
}

export async function businessTimezone(tx: Tx, businessId: string): Promise<string> {
  const b = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  return b.timezone;
}

/** Citas del barbero que ocupan horario (PENDING, CONFIRMED, COMPLETED, NO_SHOW) y se cruzan con el rango. */
export async function busyIntervals(
  tx: Tx,
  businessId: string,
  professionalId: string,
  range: Interval,
  excludeAppointmentId?: string,
): Promise<Interval[]> {
  const rows = await tx.appointment.findMany({
    where: {
      businessId,
      professionalId,
      status: { in: [...SLOT_BLOCKING_STATUSES] },
      startsAt: { lt: range.end },
      endsAt: { gt: range.start },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    },
    select: { startsAt: true, endsAt: true },
  });
  return rows.map((r) => ({ start: r.startsAt, end: r.endsAt }));
}

export type UnavailableReason = "PROFESSIONAL_INACTIVE" | "SERVICE_INACTIVE" | "NO_SHIFTS" | "TIME_OFF";

export interface Availability {
  date: string;
  timezone: string;
  durationMinutes: number;
  slots: Date[];
  /** Por qué no hay horarios (null si hay, o si ya pasaron o están ocupados). */
  unavailableReason: UnavailableReason | null;
}

/**
 * Horarios libres de un barbero para una duración en un día local del negocio, descontando días
 * libres y citas activas (`excludeAppointmentId` = la cita que se está reprogramando).
 */
export async function computeAvailabilityTx(
  tx: Tx,
  input: {
    businessId: string;
    timezone: string;
    professional: { id: string; active: boolean };
    service: { active: boolean; durationMinutes: number };
    date: string;
    now: Date;
    excludeAppointmentId?: string;
    /** Calcula como si no hubiera citas (para distinguir "ocupado" de "fuera de horario"). */
    ignoreBusy?: boolean;
  },
): Promise<Availability> {
  const { businessId, timezone, professional, service, date, now } = input;
  const result = (slots: Date[], unavailableReason: UnavailableReason | null): Availability => ({
    date,
    timezone,
    durationMinutes: service.durationMinutes,
    slots,
    unavailableReason,
  });
  if (!professional.active) return result([], "PROFESSIONAL_INACTIVE");
  if (!service.active) return result([], "SERVICE_INACTIVE");

  const shifts = await tx.professionalSchedule.findMany({
    where: { professionalId: professional.id, businessId, weekday: weekdayOf(date) },
    select: { weekday: true, startMinute: true, endMinute: true },
  });
  if (shifts.length === 0) return result([], "NO_SHIFTS");

  const day = localDayBounds(date, timezone);
  const timeOffRows = await tx.professionalTimeOff.findMany({
    where: { professionalId: professional.id, businessId, startsAt: { lt: day.end }, endsAt: { gt: day.start } },
    select: { startsAt: true, endsAt: true },
  });
  const timeOff: Interval[] = timeOffRows.map((r) => ({ start: r.startsAt, end: r.endsAt }));
  const busy = input.ignoreBusy ? [] : await busyIntervals(tx, businessId, professional.id, day, input.excludeAppointmentId);
  const base = { date, timezone, shifts, busy, durationMinutes: service.durationMinutes, now };
  const slots = availableSlots({ ...base, timeOff });
  // Sin horarios por culpa de un día libre (y no porque ya pasaron o están ocupados): se informa el motivo.
  const blockedByTimeOff = slots.length === 0 && timeOff.length > 0 && availableSlots({ ...base, timeOff: [], busy: [] }).length > 0;
  return result(slots, blockedByTimeOff ? "TIME_OFF" : null);
}

export interface AffectedAppointments {
  /** Citas futuras activas afectadas por el cambio (no se modifican: solo se avisa). */
  affectedAppointments: number;
  /** Día local (zona del negocio) de la primera afectada, para enlazar a la agenda. */
  firstAffectedDate: string | null;
}

/** Cuenta las citas futuras activas que cumplen `where` (y opcionalmente el filtro en memoria). */
export async function affectedAppointmentsTx(
  tx: Tx,
  businessId: string,
  where: Prisma.AppointmentWhereInput,
  opts: { now?: Date; filter?: (a: { startsAt: Date; endsAt: Date }) => boolean } = {},
): Promise<AffectedAppointments> {
  const now = opts.now ?? new Date();
  const rows = await tx.appointment.findMany({
    where: { ...where, businessId, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] }, startsAt: { gte: now } },
    orderBy: { startsAt: "asc" },
    select: { startsAt: true, endsAt: true },
  });
  const hits = opts.filter ? rows.filter(opts.filter) : rows;
  const timezone = hits.length ? await businessTimezone(tx, businessId) : null;
  return {
    affectedAppointments: hits.length,
    firstAffectedDate: hits[0] && timezone ? utcToZoned(hits[0].startsAt, timezone).date : null,
  };
}
