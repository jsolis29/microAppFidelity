import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { availabilityQuerySchema, timeOffSchema, weeklyScheduleSchema } from "./schemas";
import { availableSlots, localDayBounds, timeOffInterval, weekdayOf, type Interval } from "./scheduling";
import { assertModuleEnabled } from "./service";

/** Bloquea la fila del barbero: serializa ediciones concurrentes de su horario. */
async function lockProfessional(tx: Tx, businessId: string, professionalId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM professionals WHERE id = ${professionalId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound("El barbero");
}

async function businessTimezone(tx: Tx, businessId: string): Promise<string> {
  const b = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  return b.timezone;
}

// ───────────────────────── Lectura ─────────────────────────

/** Barbero con su horario semanal y los días libres vigentes o futuros. */
export async function getProfessionalSchedule(actor: StaffActor, businessId: string, professionalId: string) {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, professionalId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const professional = await tx.professional.findFirst({ where: { id, businessId } });
    if (!professional) throw errors.notFound("El barbero");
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

/** Reemplaza el horario semanal completo del barbero (una transacción, con el barbero bloqueado). */
export async function replaceWeeklySchedule(actor: StaffActor, businessId: string, professionalId: string, input: unknown, ctx: RequestContext) {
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
    return shifts;
  });
}

// ───────────────────────── Días libres ─────────────────────────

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
    return row;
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

export type UnavailableReason = "PROFESSIONAL_INACTIVE" | "SERVICE_INACTIVE" | "NO_SHIFTS" | "TIME_OFF";

export interface Availability {
  date: string;
  timezone: string;
  durationMinutes: number;
  slots: Date[];
  /** Por qué no hay horarios (null si hay, o si simplemente ya pasaron/están ocupados). */
  unavailableReason: UnavailableReason | null;
}

/**
 * Horarios libres de un barbero para un servicio en un día local del negocio.
 * Barbero o servicio inexistente (u otro negocio) → NOT_FOUND. Inactivo → sin horarios, con motivo.
 * `busy` está vacío hasta que existan citas (INC-03).
 */
export async function getAvailability(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()): Promise<Availability> {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(availabilityQuerySchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const professional = await tx.professional.findFirst({ where: { id: q.professionalId, businessId }, select: { active: true } });
    if (!professional) throw errors.notFound("El barbero");
    const service = await tx.catalogService.findFirst({ where: { id: q.serviceId, businessId }, select: { active: true, durationMinutes: true } });
    if (!service) throw errors.notFound("El servicio");
    const timezone = await businessTimezone(tx, businessId);
    const result = (slots: Date[], unavailableReason: UnavailableReason | null): Availability => ({
      date: q.date,
      timezone,
      durationMinutes: service.durationMinutes,
      slots,
      unavailableReason,
    });
    if (!professional.active) return result([], "PROFESSIONAL_INACTIVE");
    if (!service.active) return result([], "SERVICE_INACTIVE");

    const shifts = await tx.professionalSchedule.findMany({
      where: { professionalId: q.professionalId, businessId, weekday: weekdayOf(q.date) },
      select: { weekday: true, startMinute: true, endMinute: true },
    });
    if (shifts.length === 0) return result([], "NO_SHIFTS");

    const day = localDayBounds(q.date, timezone);
    const timeOffRows = await tx.professionalTimeOff.findMany({
      where: { professionalId: q.professionalId, businessId, startsAt: { lt: day.end }, endsAt: { gt: day.start } },
      select: { startsAt: true, endsAt: true },
    });
    const timeOff: Interval[] = timeOffRows.map((r) => ({ start: r.startsAt, end: r.endsAt }));
    const base = { date: q.date, timezone, shifts, busy: [], durationMinutes: service.durationMinutes, now };
    const slots = availableSlots({ ...base, timeOff });
    // Sin horarios por culpa de un día libre (y no porque ya pasaron): se informa el motivo.
    const blockedByTimeOff = slots.length === 0 && timeOff.length > 0 && availableSlots({ ...base, timeOff: [] }).length > 0;
    return result(slots, blockedByTimeOff ? "TIME_OFF" : null);
  });
}
