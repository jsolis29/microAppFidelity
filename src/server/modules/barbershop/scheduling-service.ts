import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { availabilityQuerySchema, timeOffSchema, weeklyScheduleSchema } from "./schemas";
import { isWithinShifts, overlaps, timeOffInterval } from "./scheduling";
import { assertModuleEnabled } from "./service";
import {
  affectedAppointmentsTx,
  businessTimezone,
  computeAvailabilityTx,
  lockProfessional,
  type AffectedAppointments,
  type Availability,
} from "./tx-helpers";

export type { Availability, UnavailableReason } from "./tx-helpers";

// ───────────────────────── Lectura ─────────────────────────

/** Barbero con su horario semanal y los días libres vigentes o futuros. */
export async function getProfessionalSchedule(actor: StaffActor, businessId: string, professionalId: string) {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, professionalId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const professional = await tx.professional.findFirst({ where: { id, businessId } });
    if (!professional) throw errors.notFound("El profesional");
    const timezone = await businessTimezone(tx, businessId);
    const shifts = await tx.professionalSchedule.findMany({
      where: { professionalId: id, businessId },
      orderBy: [{ weekday: "asc" }, { startMinute: "asc" }],
      select: { weekday: true, startMinute: true, endMinute: true },
    });
    const timeOff = await tx.professionalTimeOff.findMany({
      where: { professionalId: id, businessId, endsAt: { gt: new Date() } },
      orderBy: { startsAt: "asc" },
      select: { id: true, startsAt: true, endsAt: true, reason: true },
    });
    const services = await tx.catalogService.findMany({
      where: { businessId, active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, durationMinutes: true },
    });
    return { professional, timezone, shifts, timeOff, services };
  });
}

// ───────────────────────── Horario semanal ─────────────────────────

/**
 * Reemplaza el horario semanal completo del barbero (una transacción, con el barbero bloqueado).
 * No toca las citas: devuelve cuántas citas futuras activas quedan fuera del horario nuevo.
 */
export async function replaceWeeklySchedule(
  actor: StaffActor,
  businessId: string,
  professionalId: string,
  input: unknown,
  ctx: RequestContext,
): Promise<AffectedAppointments> {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, professionalId);
  const { shifts } = parseInput(weeklyScheduleSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    await lockProfessional(tx, businessId, id);
    await tx.professionalSchedule.deleteMany({ where: { professionalId: id, businessId } });
    if (shifts.length) {
      await tx.professionalSchedule.createMany({ data: shifts.map((s) => ({ ...s, businessId, professionalId: id })) });
    }
    await audit(tx, actor, {
      businessId,
      action: "professional.schedule_replaced",
      entityType: "professional",
      entityId: id,
      metadata: { shifts: shifts.map((s) => [s.weekday, s.startMinute, s.endMinute]) },
      ip: ctx.ip,
    });
    const timezone = await businessTimezone(tx, businessId);
    return affectedAppointmentsTx(tx, businessId, { professionalId: id }, {
      filter: (a) => !isWithinShifts({ start: a.startsAt, end: a.endsAt }, shifts, timezone),
    });
  });
}

// ───────────────────────── Días libres ─────────────────────────

/** Agrega un día libre. No cancela citas: devuelve cuántas citas futuras activas se cruzan con él. */
export async function addTimeOff(actor: StaffActor, businessId: string, professionalId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, professionalId);
  const data = parseInput(timeOffSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    await lockProfessional(tx, businessId, id);
    const timezone = await businessTimezone(tx, businessId);
    const range = timeOffInterval(
      { startDate: data.startDate, endDate: data.endDate, startMinute: data.startTime, endMinute: data.endTime },
      timezone,
    );
    if (range.end <= range.start) {
      throw new AppError("VALIDATION", "Revisa los datos del formulario.", { endTime: ["Debe ser posterior al inicio."] });
    }
    const row = await tx.professionalTimeOff.create({
      data: { businessId, professionalId: id, startsAt: range.start, endsAt: range.end, reason: data.reason, createdById: actor.userId },
    });
    await audit(tx, actor, {
      businessId,
      action: "professional.time_off_added",
      entityType: "professional",
      entityId: id,
      metadata: { timeOffId: row.id, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() },
      ip: ctx.ip,
    });
    const affected = await affectedAppointmentsTx(tx, businessId, { professionalId: id, startsAt: { lt: row.endsAt }, endsAt: { gt: row.startsAt } }, {
      filter: (a) => overlaps({ start: a.startsAt, end: a.endsAt }, { start: row.startsAt, end: row.endsAt }),
    });
    return { ...row, ...affected };
  });
}

export async function removeTimeOff(actor: StaffActor, businessId: string, timeOffId: string, ctx: RequestContext) {
  assertPermission(actor, "schedule:manage", businessId);
  const id = parseInput(uuidSchema, timeOffId);
  await withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const row = await tx.professionalTimeOff.findFirst({ where: { id, businessId } });
    if (!row) throw errors.notFound("El día libre");
    await tx.professionalTimeOff.delete({ where: { id } });
    await audit(tx, actor, {
      businessId,
      action: "professional.time_off_removed",
      entityType: "professional",
      entityId: row.professionalId,
      metadata: { timeOffId: id, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() },
      ip: ctx.ip,
    });
  });
}

// ───────────────────────── Disponibilidad ─────────────────────────

/**
 * Horarios libres de un barbero para un servicio en un día local del negocio, descontando días
 * libres y citas activas. Barbero o servicio inexistente (u otro negocio) → NOT_FOUND.
 * Inactivo → sin horarios, con motivo. No aplica la ventana de 60 días (vista previa); la reserva sí.
 */
export async function getAvailability(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()): Promise<Availability> {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(availabilityQuerySchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const professional = await tx.professional.findFirst({ where: { id: q.professionalId, businessId }, select: { id: true, active: true } });
    if (!professional) throw errors.notFound("El profesional");
    const service = await tx.catalogService.findFirst({ where: { id: q.serviceId, businessId }, select: { active: true, durationMinutes: true } });
    if (!service) throw errors.notFound("El servicio");
    const timezone = await businessTimezone(tx, businessId);
    return computeAvailabilityTx(tx, { businessId, timezone, professional, service, date: q.date, now });
  });
}
