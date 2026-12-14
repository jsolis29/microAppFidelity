import type { Appointment, AppointmentStatus } from "@/generated/prisma/client";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isExclusionViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { bookingWindowProblem, canReschedule, canTransition, statusAfterReschedule, BOOKING_WINDOW_DAYS } from "./appointments";
import {
  agendaDaySchema,
  cancelAppointmentSchema,
  createAppointmentSchema,
  customerSearchSchema,
  findSlotsSchema,
  rescheduleAppointmentSchema,
  updateAppointmentSchema,
} from "./schemas";
import { addDaysToDate, localDayBounds, todayIn, utcToZoned, weekdayOf } from "./scheduling";
import { assertModuleEnabled } from "./service";
import { businessTimezone, computeAvailabilityTx } from "./tx-helpers";

const SLOT_TAKEN = () =>
  new AppError("CONFLICT", "Ese horario se acaba de ocupar. Elige otro.", { startsAt: ["Ese horario ya está ocupado."] });

function slotError(message: string) {
  return new AppError("VALIDATION", message, { startsAt: [message] });
}

function rethrowSlotTaken(err: unknown): never {
  if (isExclusionViolation(err, "appointments_no_overlap")) throw SLOT_TAKEN();
  throw err;
}

/** Bloquea la cita (FOR UPDATE) para serializar cambios de estado y reprogramaciones. */
async function lockAppointment(tx: Tx, businessId: string, appointmentId: string): Promise<Appointment> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM appointments WHERE id = ${appointmentId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound("La cita");
  return tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
}

/** Barbero y servicio del negocio y activos; el servicio se devuelve completo para la copia en la cita. */
async function loadBookable(tx: Tx, businessId: string, professionalId: string, serviceId: string) {
  const professional = await tx.professional.findFirst({ where: { id: professionalId, businessId }, select: { id: true, active: true } });
  if (!professional) throw errors.notFound("El barbero");
  const service = await tx.catalogService.findFirst({ where: { id: serviceId, businessId } });
  if (!service) throw errors.notFound("El servicio");
  if (!professional.active) throw new AppError("VALIDATION", "El barbero está inactivo.", { professionalId: ["El barbero está inactivo."] });
  if (!service.active) throw new AppError("VALIDATION", "El servicio está inactivo.", { serviceId: ["El servicio está inactivo."] });
  return { professional, service };
}

/**
 * El inicio pedido debe ser uno de los horarios disponibles (horario del barbero, sin días libres,
 * rejilla de 15 min, ventana de reserva) y no chocar con otra cita activa.
 * Ocupado → CONFLICT; cualquier otro motivo → VALIDATION. La EXCLUDE de la base cubre las carreras.
 */
async function assertSlotBookable(
  tx: Tx,
  args: {
    businessId: string;
    professional: { id: string; active: boolean };
    service: { active: boolean; durationMinutes: number };
    startsAt: Date;
    now: Date;
    excludeAppointmentId?: string;
  },
) {
  const window = bookingWindowProblem(args.startsAt, args.now);
  if (window === "PAST") throw slotError("No se pueden agendar citas en el pasado.");
  if (window === "TOO_FAR") throw slotError(`Solo se puede agendar hasta ${BOOKING_WINDOW_DAYS} días adelante.`);
  const timezone = await businessTimezone(tx, args.businessId);
  const date = utcToZoned(args.startsAt, timezone).date;
  const common = { businessId: args.businessId, timezone, professional: args.professional, service: args.service, date, now: args.now, excludeAppointmentId: args.excludeAppointmentId };
  const t = args.startsAt.getTime();
  const free = await computeAvailabilityTx(tx, common);
  if (free.slots.some((s) => s.getTime() === t)) return;
  const ignoringBusy = await computeAvailabilityTx(tx, { ...common, ignoreBusy: true });
  if (ignoringBusy.slots.some((s) => s.getTime() === t)) throw SLOT_TAKEN();
  throw slotError("Ese horario no está disponible: fuera del horario del barbero o en un día libre.");
}

async function assertProfileOfBusiness(tx: Tx, businessId: string, profileId: string) {
  const p = await tx.customerBusinessProfile.findFirst({ where: { id: profileId, businessId, anonymizedAt: null }, select: { id: true } });
  if (!p) throw errors.notFound("El cliente");
}

function customerData(v: { profileId?: string; guestName?: string; guestPhone?: string }) {
  return v.profileId
    ? { profileId: v.profileId, guestName: null, guestPhone: null }
    : { profileId: null, guestName: v.guestName ?? null, guestPhone: v.guestPhone ?? null };
}

// ───────────────────────── Crear y modificar ─────────────────────────

export async function createAppointment(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const data = parseInput(createAppointmentSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { professional, service } = await loadBookable(tx, businessId, data.professionalId, data.serviceId);
    if (data.profileId) await assertProfileOfBusiness(tx, businessId, data.profileId);
    await assertSlotBookable(tx, { businessId, professional, service, startsAt: data.startsAt, now });
    const appointment = await tx.appointment.create({
      data: {
        businessId,
        professionalId: professional.id,
        serviceId: service.id,
        ...customerData(data),
        startsAt: data.startsAt,
        endsAt: new Date(data.startsAt.getTime() + service.durationMinutes * 60_000),
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        priceCents: service.priceCents,
        notes: data.notes ?? null,
        createdById: actor.userId,
      },
    });
    await audit(tx, actor, {
      businessId,
      action: "appointment.created",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { professionalId: professional.id, serviceId: service.id, startsAt: appointment.startsAt.toISOString(), guest: !data.profileId },
      ip: ctx.ip,
    });
    return appointment;
  }).catch(rethrowSlotTaken);
}

/** Cambia barbero, servicio u hora. Se revalida todo y la cita vuelve a PENDIENTE. */
export async function rescheduleAppointment(
  actor: StaffActor,
  businessId: string,
  appointmentId: string,
  input: unknown,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  const data = parseInput(rescheduleAppointmentSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    if (!canReschedule(before.status)) throw errors.precondition("Solo se reprograman citas pendientes o confirmadas.");
    const { professional, service } = await loadBookable(tx, businessId, data.professionalId, data.serviceId);
    await assertSlotBookable(tx, { businessId, professional, service, startsAt: data.startsAt, now, excludeAppointmentId: id });
    const updated = await tx.appointment.update({
      where: { id },
      data: {
        professionalId: professional.id,
        serviceId: service.id,
        startsAt: data.startsAt,
        endsAt: new Date(data.startsAt.getTime() + service.durationMinutes * 60_000),
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        priceCents: service.priceCents,
        status: statusAfterReschedule(),
      },
    });
    await audit(tx, actor, {
      businessId,
      action: "appointment.rescheduled",
      entityType: "appointment",
      entityId: id,
      metadata: {
        from: { professionalId: before.professionalId, serviceId: before.serviceId, startsAt: before.startsAt.toISOString(), status: before.status },
        to: { professionalId: updated.professionalId, serviceId: updated.serviceId, startsAt: updated.startsAt.toISOString() },
      },
      ip: ctx.ip,
    });
    return updated;
  }).catch(rethrowSlotTaken);
}

/** Notas y cliente de una cita activa. */
export async function updateAppointment(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  const data = parseInput(updateAppointmentSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    if (!canReschedule(before.status)) throw errors.precondition("Solo se editan citas pendientes o confirmadas.");
    const changesCustomer = Boolean(data.profileId || data.guestName);
    if (data.profileId) await assertProfileOfBusiness(tx, businessId, data.profileId);
    const updated = await tx.appointment.update({
      where: { id },
      data: { notes: data.notes ?? null, ...(changesCustomer ? customerData(data) : {}) },
    });
    await audit(tx, actor, {
      businessId,
      action: "appointment.updated",
      entityType: "appointment",
      entityId: id,
      metadata: { customerChanged: changesCustomer, notesChanged: (before.notes ?? null) !== (updated.notes ?? null) },
      ip: ctx.ip,
    });
    return updated;
  });
}

async function transition(
  actor: StaffActor,
  businessId: string,
  appointmentId: string,
  to: AppointmentStatus,
  ctx: RequestContext,
  extra: { cancelReason?: string } = {},
) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    if (before.status === to) return before; // doble clic: sin cambios ni auditoría repetida
    if (!canTransition(before.status, to)) throw errors.precondition("La cita no está en un estado que permita este cambio.");
    const updated = await tx.appointment.update({
      where: { id },
      data: to === "CANCELLED" ? { status: to, cancelledAt: new Date(), cancelReason: extra.cancelReason ?? null } : { status: to },
    });
    await audit(tx, actor, {
      businessId,
      action: to === "CANCELLED" ? "appointment.cancelled" : "appointment.confirmed",
      entityType: "appointment",
      entityId: id,
      metadata: { from: before.status, to, ...(to === "CANCELLED" ? { withReason: Boolean(extra.cancelReason) } : {}) },
      ip: ctx.ip,
    });
    return updated;
  });
}

export async function confirmAppointment(actor: StaffActor, businessId: string, appointmentId: string, ctx: RequestContext) {
  return transition(actor, businessId, appointmentId, "CONFIRMED", ctx);
}

/** Cancela (motivo opcional). Libera el horario: la EXCLUDE solo considera citas PENDING/CONFIRMED. */
export async function cancelAppointment(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "appointment:manage", businessId);
  const { reason } = parseInput(cancelAppointmentSchema, input ?? {});
  return transition(actor, businessId, appointmentId, "CANCELLED", ctx, { cancelReason: reason });
}

// ───────────────────────── Lectura ─────────────────────────

/** Agenda de un día local del negocio: barberos con sus turnos y días libres de ese día, y las citas. */
export async function getAgendaDay(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(agendaDaySchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { timezone, currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, currency: true } });
    const today = todayIn(timezone, now);
    const date = q.date ?? today;
    const day = localDayBounds(date, timezone);

    const appointments = await tx.appointment.findMany({
      where: { businessId, startsAt: { gte: day.start, lt: day.end }, ...(q.professionalId ? { professionalId: q.professionalId } : {}) },
      orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
      include: { profile: { select: { id: true, displayName: true, phone: true, anonymizedAt: true } } },
    });
    const withAppointments = new Set(appointments.map((a) => a.professionalId));
    const professionals = await tx.professional.findMany({
      where: {
        businessId,
        ...(q.professionalId ? { id: q.professionalId } : { OR: [{ active: true }, { id: { in: [...withAppointments] } }] }),
      },
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    });
    const ids = professionals.map((p) => p.id);
    const shifts = await tx.professionalSchedule.findMany({
      where: { businessId, professionalId: { in: ids }, weekday: weekdayOf(date) },
      orderBy: { startMinute: "asc" },
      select: { professionalId: true, startMinute: true, endMinute: true },
    });
    const timeOff = await tx.professionalTimeOff.findMany({
      where: { businessId, professionalId: { in: ids }, startsAt: { lt: day.end }, endsAt: { gt: day.start } },
      orderBy: { startsAt: "asc" },
      select: { professionalId: true, startsAt: true, endsAt: true, reason: true },
    });

    return {
      date,
      today,
      timezone,
      currency,
      dayStart: day.start,
      dayEnd: day.end,
      professionals: professionals.map((p) => ({
        ...p,
        shifts: shifts.filter((s) => s.professionalId === p.id).map((s) => ({ startMinute: s.startMinute, endMinute: s.endMinute })),
        timeOff: timeOff.filter((o) => o.professionalId === p.id).map((o) => ({ startsAt: o.startsAt, endsAt: o.endsAt, reason: o.reason })),
      })),
      appointments: appointments.map((a) => ({
        id: a.id,
        professionalId: a.professionalId,
        serviceId: a.serviceId,
        serviceName: a.serviceName,
        durationMinutes: a.durationMinutes,
        priceCents: a.priceCents,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        status: a.status,
        notes: a.notes,
        cancelReason: a.cancelReason,
        profileId: a.profile && !a.profile.anonymizedAt ? a.profile.id : null,
        customerName: a.profile ? (a.profile.anonymizedAt ? "Cliente eliminado" : a.profile.displayName) : (a.guestName ?? ""),
        customerPhone: a.profile ? (a.profile.anonymizedAt ? null : a.profile.phone) : a.guestPhone,
        isGuest: !a.profileId,
        guestName: a.guestName,
        guestPhone: a.guestPhone,
      })),
    };
  });
}

/** Datos para el formulario de reserva: barberos y servicios activos y el rango de fechas reservable. */
export async function getBookingSetup(actor: StaffActor, businessId: string, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { timezone, currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, currency: true } });
    const professionals = await tx.professional.findMany({
      where: { businessId, active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    });
    const services = await tx.catalogService.findMany({
      where: { businessId, active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, durationMinutes: true, priceCents: true },
    });
    const today = todayIn(timezone, now);
    return { timezone, currency, today, maxDate: addDaysToDate(today, BOOKING_WINDOW_DAYS), professionals, services };
  });
}

/** Una cita (para reprogramarla o editarla). */
export async function getAppointment(actor: StaffActor, businessId: string, appointmentId: string) {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const a = await tx.appointment.findFirst({
      where: { id, businessId },
      include: { profile: { select: { displayName: true, anonymizedAt: true } } },
    });
    if (!a) throw errors.notFound("La cita");
    const timezone = await businessTimezone(tx, businessId);
    return {
      ...a,
      timezone,
      date: utcToZoned(a.startsAt, timezone).date,
      customerName: a.profile ? (a.profile.anonymizedAt ? "Cliente eliminado" : a.profile.displayName) : (a.guestName ?? ""),
    };
  });
}

/**
 * Horarios para reservar: de un barbero o de todos los activos ("cualquiera"), dentro de la ventana
 * de reserva. `excludeAppointmentId` = la cita que se reprograma (no se bloquea a sí misma).
 */
export async function findSlots(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(findSlotsSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const service = await tx.catalogService.findFirst({ where: { id: q.serviceId, businessId }, select: { active: true, durationMinutes: true } });
    if (!service) throw errors.notFound("El servicio");
    const professionals = await tx.professional.findMany({
      where: { businessId, ...(q.professionalId ? { id: q.professionalId } : { active: true }) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    });
    if (q.professionalId && professionals.length === 0) throw errors.notFound("El barbero");
    const timezone = await businessTimezone(tx, businessId);
    const options = [];
    for (const p of professionals) {
      const a = await computeAvailabilityTx(tx, { businessId, timezone, professional: p, service, date: q.date, now, excludeAppointmentId: q.excludeAppointmentId });
      const slots = a.slots.filter((s) => bookingWindowProblem(s, now) === null);
      options.push({ professionalId: p.id, professionalName: p.name, slots, unavailableReason: a.unavailableReason });
    }
    return { date: q.date, timezone, durationMinutes: service.durationMinutes, options };
  });
}

/** Busca clientes del negocio por nombre, teléfono o correo (máx. 8). */
export async function searchAgendaCustomers(actor: StaffActor, businessId: string, input: unknown) {
  assertPermission(actor, "appointment:manage", businessId);
  assertPermission(actor, "customer:read", businessId);
  const { q } = parseInput(customerSearchSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const rows = await tx.customerBusinessProfile.findMany({
      where: {
        businessId,
        anonymizedAt: null,
        OR: [
          { displayName: { contains: q, mode: "insensitive" } },
          { phone: { contains: q } },
          { customer: { email: { contains: q.toLowerCase() } } },
        ],
      },
      orderBy: { displayName: "asc" },
      take: 8,
      select: { id: true, displayName: true, phone: true, customer: { select: { email: true } } },
    });
    return rows.map((r) => ({ id: r.id, displayName: r.displayName, phone: r.phone, email: r.customer.email }));
  });
}
