import type { AppointmentEventType, AppointmentStatus, Prisma } from "@/generated/prisma/client";
import { assertPermission, membershipFor, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isExclusionViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { registerCustomerInPersonTx, withCustomerIdentity } from "@/server/modules/cards/service";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { enqueueConfirmation } from "@/server/modules/whatsapp/enqueue";
import {
  ANONYMOUS_WALK_IN_NAME,
  bookingWindowProblem,
  canReschedule,
  canVoidAttendance,
  completableFrom,
  noShowFrom,
  rescheduleWindowDays,
  statusAfterReschedule,
  transitionProblem,
  walkInStart,
  BOOKING_WINDOW_DAYS,
  type TransitionProblem,
} from "./appointments";
import { appointmentStampSettingsTx } from "./appointment-stamp-service";
import { appointmentStampKey, appointmentStampProblemMessage, canOfferStamp, isAppointmentStampDay, stampWindowClosed } from "./appointment-stamps";
import { afterAttendanceRecorded } from "./attendance-hooks";
import { defaultsToMyAppointments, linkCustomerProblem, resolveAgendaProfessionals, stampStateAfterLink, LINK_CUSTOMER_WINDOW_DAYS } from "./links";
import { firstName, groupByLocalDay, localWeekBounds, professionalDayOff, weekDates, type DayOffKind } from "./agenda-week";
import {
  agendaDaySchema,
  agendaRevisionSchema,
  agendaWeekSchema,
  appointmentTransitionSchema,
  cancelAppointmentSchema,
  createAppointmentSchema,
  customerSearchSchema,
  findSlotsSchema,
  linkCustomerSchema,
  rescheduleAppointmentSchema,
  updateAppointmentSchema,
  voidAttendanceSchema,
  walkInSchema,
} from "./schemas";
import { addDaysToDate, localDayBounds, todayIn, utcToZoned, weekdayOf } from "./scheduling";
import { assertSkippedAcknowledged, createSeriesTx, planSeriesTx, seriesInfoTx } from "./series-service";
import { assertModuleEnabled, myProfessionalTx } from "./service";
import { businessTimezone, computeAvailabilityTx, lockAppointment, lockProfessional } from "./tx-helpers";

const SLOT_TAKEN = () =>
  new AppError("CONFLICT", "Ese horario se acaba de ocupar. Elige otro.", { startsAt: ["Ese horario ya está ocupado."] });

function slotError(message: string) {
  return new AppError("VALIDATION", message, { startsAt: [message] });
}

export function rethrowSlotTaken(err: unknown): never {
  if (isExclusionViolation(err, "appointments_no_overlap")) throw SLOT_TAKEN();
  throw err;
}

const STALE = () => new AppError("CONFLICT", "La cita cambió, recarga la agenda.");

/** Historial visible (solo inserción). Se escribe en la misma transacción que el cambio. */
export async function recordEvent(
  tx: Tx,
  /** userId null = no fue el personal (p. ej. el cliente desde el enlace para agendar). */
  actor: { userId: string | null; name: string },
  e: { businessId: string; appointmentId: string; type: AppointmentEventType; from?: AppointmentStatus | null; to?: AppointmentStatus | null; data?: Prisma.InputJsonValue },
) {
  await tx.appointmentEvent.create({
    data: {
      businessId: e.businessId,
      appointmentId: e.appointmentId,
      type: e.type,
      fromStatus: e.from ?? null,
      toStatus: e.to ?? null,
      actorId: actor.userId,
      actorName: actor.name.slice(0, 120),
      data: e.data,
    },
  });
}

export async function professionalName(tx: Tx, businessId: string, professionalId: string) {
  const p = await tx.professional.findFirst({ where: { id: professionalId, businessId }, select: { name: true } });
  return p?.name ?? null;
}

/** Barbero y servicio del negocio y activos; el servicio se devuelve completo para la copia en la cita. */
export async function loadBookable(tx: Tx, businessId: string, professionalId: string, serviceId: string) {
  const professional = await tx.professional.findFirst({ where: { id: professionalId, businessId }, select: { id: true, active: true } });
  if (!professional) throw errors.notFound("El profesional");
  const service = await tx.catalogService.findFirst({ where: { id: serviceId, businessId } });
  if (!service) throw errors.notFound("El servicio");
  if (!professional.active) throw new AppError("VALIDATION", "El profesional está inactivo.", { professionalId: ["El profesional está inactivo."] });
  if (!service.active) throw new AppError("VALIDATION", "El servicio está inactivo.", { serviceId: ["El servicio está inactivo."] });
  return { professional, service };
}

/**
 * El inicio pedido debe ser uno de los horarios disponibles (horario del barbero, sin días libres,
 * rejilla de 15 min, ventana de reserva) y no chocar con otra cita activa.
 * Ocupado → CONFLICT; cualquier otro motivo → VALIDATION. La EXCLUDE de la base cubre las carreras.
 */
export async function assertSlotBookable(
  tx: Tx,
  args: {
    businessId: string;
    professional: { id: string; active: boolean };
    service: { active: boolean; durationMinutes: number };
    startsAt: Date;
    now: Date;
    excludeAppointmentId?: string;
    windowDays?: number;
  },
) {
  const windowDays = args.windowDays ?? BOOKING_WINDOW_DAYS;
  const window = bookingWindowProblem(args.startsAt, args.now, windowDays);
  if (window === "PAST") throw slotError("No se pueden agendar citas en el pasado.");
  if (window === "TOO_FAR") throw slotError(`Solo se puede agendar hasta ${windowDays} días adelante.`);
  const timezone = await businessTimezone(tx, args.businessId);
  const date = utcToZoned(args.startsAt, timezone).date;
  const common = { businessId: args.businessId, timezone, professional: args.professional, service: args.service, date, now: args.now, excludeAppointmentId: args.excludeAppointmentId };
  const t = args.startsAt.getTime();
  const free = await computeAvailabilityTx(tx, common);
  if (free.slots.some((s) => s.getTime() === t)) return;
  const ignoringBusy = await computeAvailabilityTx(tx, { ...common, ignoreBusy: true });
  if (ignoringBusy.slots.some((s) => s.getTime() === t)) throw SLOT_TAKEN();
  throw slotError("Ese horario no está disponible: fuera del horario del profesional o en un día libre.");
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
  const termsVersion = data.newCustomer ? (await getPlatformSettings()).security.termsVersion : "";
  return withCustomerIdentity(businessId, { email: data.newCustomer ? data.guestEmail : undefined, cedula: data.newCustomer ? data.guestCedula : undefined }, async (tx, identity) => {
    await assertModuleEnabled(tx, businessId);
    const { professional, service } = await loadBookable(tx, businessId, data.professionalId, data.serviceId);
    if (data.profileId) await assertProfileOfBusiness(tx, businessId, data.profileId);
    if (data.newCustomer) {
      const { profileId } = await registerCustomerInPersonTx(tx, actor, { businessId, identity, name: data.guestName!, cedula: data.guestCedula!, phone: data.guestPhone, termsVersion }, ctx);
      Object.assign(data, { profileId, guestName: undefined, guestPhone: undefined });
    }
    // Serializa reservas del barbero: COMPLETED/NO_SHOW bloquean el horario pero no están en la EXCLUDE.
    await lockProfessional(tx, businessId, professional.id);
    await assertSlotBookable(tx, { businessId, professional, service, startsAt: data.startsAt, now });
    const base = {
      professionalId: professional.id,
      serviceId: service.id,
      ...customerData(data),
      serviceName: service.name,
      durationMinutes: service.durationMinutes,
      priceCents: service.priceCents,
      notes: data.notes ?? null,
      status: data.confirmed ? ("CONFIRMED" as const) : ("PENDING" as const),
    };
    if (data.repeatWeeks && data.repeatMonths) {
      const plan = await planSeriesTx(tx, { businessId, professionalId: professional.id, durationMinutes: service.durationMinutes, startsAt: data.startsAt, everyWeeks: data.repeatWeeks, months: data.repeatMonths, now });
      assertSkippedAcknowledged(plan, data.seriesSkipped);
      const first = await createSeriesTx(tx, actor, { businessId, everyWeeks: data.repeatWeeks, plan, appointment: base, professionalName: await professionalName(tx, businessId, professional.id) }, ctx);
      // Una sola confirmación por serie; cada cita tendrá su recordatorio.
      if (first.status === "CONFIRMED") await enqueueConfirmation(tx, businessId, first, now);
      return first;
    }
    const appointment = await tx.appointment.create({
      data: { businessId, ...base, startsAt: data.startsAt, endsAt: new Date(data.startsAt.getTime() + service.durationMinutes * 60_000), createdById: actor.userId },
    });
    await recordEvent(tx, actor, {
      businessId,
      appointmentId: appointment.id,
      type: "CREATED",
      to: appointment.status,
      data: { startsAt: appointment.startsAt.toISOString(), professionalName: await professionalName(tx, businessId, professional.id), serviceName: service.name },
    });
    await audit(tx, actor, {
      businessId,
      action: "appointment.created",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { professionalId: professional.id, serviceId: service.id, startsAt: appointment.startsAt.toISOString(), guest: !data.profileId, confirmed: data.confirmed },
      ip: ctx.ip,
    });
    if (appointment.status === "CONFIRMED") await enqueueConfirmation(tx, businessId, appointment, now);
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
    await lockProfessional(tx, businessId, professional.id);
    await assertSlotBookable(tx, { businessId, professional, service, startsAt: data.startsAt, now, excludeAppointmentId: id, windowDays: rescheduleWindowDays(before.startsAt, now) });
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
    await recordEvent(tx, actor, {
      businessId,
      appointmentId: id,
      type: "RESCHEDULED",
      from: before.status,
      to: updated.status,
      data: {
        from: { startsAt: before.startsAt.toISOString(), professionalName: await professionalName(tx, businessId, before.professionalId), serviceName: before.serviceName },
        to: { startsAt: updated.startsAt.toISOString(), professionalName: await professionalName(tx, businessId, updated.professionalId), serviceName: updated.serviceName },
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
    const notesChanged = (before.notes ?? null) !== (updated.notes ?? null);
    if (changesCustomer || notesChanged) {
      await recordEvent(tx, actor, { businessId, appointmentId: id, type: "UPDATED", data: { customerChanged: changesCustomer, notesChanged } });
    }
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

const TRANSITION_EVENT: Partial<Record<AppointmentStatus, AppointmentEventType>> = {
  CONFIRMED: "CONFIRMED",
  CANCELLED: "CANCELLED",
  COMPLETED: "COMPLETED",
  NO_SHOW: "NO_SHOW",
};

const AUDIT_ACTION: Partial<Record<AppointmentStatus, string>> = {
  CONFIRMED: "appointment.confirmed",
  CANCELLED: "appointment.cancelled",
  COMPLETED: "appointment.completed",
  NO_SHOW: "appointment.no_show",
};

function transitionError(problem: TransitionProblem, to: AppointmentStatus, startsAt: Date, timezone: string): AppError {
  const hhmm = (d: Date) => {
    const m = utcToZoned(d, timezone).minute;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  if (problem === "TOO_EARLY" && to === "COMPLETED") return errors.precondition(`Todavía no: se puede completar desde las ${hhmm(completableFrom(startsAt))} (30 min antes del inicio).`);
  if (problem === "TOO_EARLY" && to === "NO_SHOW") return errors.precondition(`Todavía no: "No asistió" se puede marcar desde las ${hhmm(noShowFrom(startsAt))} (15 min después del inicio).`);
  if (problem === "TOO_LATE") return errors.precondition("Solo se puede completar el mismo día de la cita.");
  return errors.precondition("La cita no está en un estado que permita este cambio.");
}

/**
 * Cambio de estado con la cita bloqueada (FOR UPDATE):
 * 1. Mismo estado de destino → sin cambios (doble clic, sin auditoría repetida).
 * 2. La pantalla mostraba otro estado u otra hora (`expectedStatus`/`expectedStartsAt`) → CONFLICT.
 * 3. Matriz y ventanas de tiempo (`transitionProblem`) → PRECONDITION_FAILED con el motivo.
 */
async function transition(
  actor: StaffActor,
  businessId: string,
  appointmentId: string,
  to: AppointmentStatus,
  guard: { expectedStatus?: AppointmentStatus; expectedStartsAt?: Date },
  ctx: RequestContext,
  now: Date,
  extra: { cancelReason?: string } = {},
) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    if (before.status === to) return before;
    if (guard.expectedStatus && guard.expectedStatus !== before.status) throw STALE();
    if (guard.expectedStartsAt && guard.expectedStartsAt.getTime() !== before.startsAt.getTime()) throw STALE();
    const timezone = await businessTimezone(tx, businessId);
    const problem = transitionProblem(before.status, to, { startsAt: before.startsAt, now, timeZone: timezone });
    if (problem) throw transitionError(problem, to, before.startsAt, timezone);

    const data: Prisma.AppointmentUpdateInput =
      to === "CANCELLED"
        ? { status: to, cancelledAt: now, cancelReason: extra.cancelReason ?? null }
        : to === "COMPLETED"
          ? { status: to, completedAt: now, completedById: actor.userId }
          : to === "NO_SHOW"
            ? { status: to, noShowAt: now }
            : { status: to };
    const updated = await tx.appointment.update({ where: { id }, data });
    await recordEvent(tx, actor, {
      businessId,
      appointmentId: id,
      type: TRANSITION_EVENT[to]!,
      from: before.status,
      to,
      data: to === "CANCELLED" && extra.cancelReason ? { reason: extra.cancelReason } : undefined,
    });
    await audit(tx, actor, {
      businessId,
      action: AUDIT_ACTION[to]!,
      entityType: "appointment",
      entityId: id,
      metadata: { from: before.status, to, ...(to === "CANCELLED" ? { withReason: Boolean(extra.cancelReason) } : {}) },
      ip: ctx.ip,
    });
    if (to === "CONFIRMED") await enqueueConfirmation(tx, businessId, updated, now);
    if (to === "COMPLETED") return afterAttendanceRecorded(tx, actor, updated, ctx, now);
    return updated;
  });
}

export async function confirmAppointment(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  const guard = parseInput(appointmentTransitionSchema, input ?? {});
  return transition(actor, businessId, appointmentId, "CONFIRMED", guard, ctx, now);
}

/** Cancela (motivo opcional). Libera el horario. */
export async function cancelAppointment(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const { reason, ...guard } = parseInput(cancelAppointmentSchema, input ?? {});
  return transition(actor, businessId, appointmentId, "CANCELLED", guard, ctx, now, { cancelReason: reason });
}

/** Registra la asistencia (CIT-11). Desde 30 min antes del inicio hasta el fin de ese día; desde NO_SHOW, solo el mismo día. */
export async function completeAppointment(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  const guard = parseInput(appointmentTransitionSchema, input ?? {});
  return transition(actor, businessId, appointmentId, "COMPLETED", guard, ctx, now);
}

/** "No asistió" (CIT-13): desde el inicio + 15 min. Sin penalización (D10); el horario no se libera solo. */
export async function markNoShow(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  const guard = parseInput(appointmentTransitionSchema, input ?? {});
  return transition(actor, businessId, appointmentId, "NO_SHOW", guard, ctx, now);
}

/**
 * Llegada sin cita (CIT-14): crea una cita COMPLETED que empieza ahora (redondeado hacia abajo a 5 min),
 * con la copia del servicio. Barbero y servicio deben estar activos, pero **no** se exige horario,
 * rejilla, ventana ni hueco libre: el cliente ya está en la silla. Puede solaparse con otra cita (la agenda
 * muestra ambas). Cliente opcional: sin perfil ni nombre se guarda como "Cliente sin cita".
 */
export async function registerWalkIn(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const data = parseInput(walkInSchema, input);
  const termsVersion = data.newCustomer ? (await getPlatformSettings()).security.termsVersion : "";
  return withCustomerIdentity(businessId, { email: data.newCustomer ? data.guestEmail : undefined, cedula: data.newCustomer ? data.guestCedula : undefined }, async (tx, identity) => {
    await assertModuleEnabled(tx, businessId);
    const { professional, service } = await loadBookable(tx, businessId, data.professionalId, data.serviceId);
    if (data.profileId) await assertProfileOfBusiness(tx, businessId, data.profileId);
    if (data.newCustomer) {
      const { profileId } = await registerCustomerInPersonTx(tx, actor, { businessId, identity, name: data.guestName!, cedula: data.guestCedula!, phone: data.guestPhone, termsVersion }, ctx);
      Object.assign(data, { profileId, guestName: undefined, guestPhone: undefined });
    }
    await lockProfessional(tx, businessId, professional.id);
    const startsAt = walkInStart(now);
    const customer = data.profileId || data.guestName ? customerData(data) : { profileId: null, guestName: ANONYMOUS_WALK_IN_NAME, guestPhone: data.guestPhone ?? null };
    const appointment = await tx.appointment.create({
      data: {
        businessId,
        professionalId: professional.id,
        serviceId: service.id,
        ...customer,
        startsAt,
        endsAt: new Date(startsAt.getTime() + service.durationMinutes * 60_000),
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        priceCents: service.priceCents,
        notes: data.notes ?? null,
        status: "COMPLETED",
        completedAt: now,
        completedById: actor.userId,
        isWalkIn: true,
        createdById: actor.userId,
      },
    });
    await recordEvent(tx, actor, {
      businessId,
      appointmentId: appointment.id,
      type: "WALK_IN",
      to: "COMPLETED",
      data: { startsAt: startsAt.toISOString(), professionalName: await professionalName(tx, businessId, professional.id), serviceName: service.name },
    });
    await audit(tx, actor, {
      businessId,
      action: "appointment.walk_in",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { professionalId: professional.id, serviceId: service.id, guest: !data.profileId },
      ip: ctx.ip,
    });
    return afterAttendanceRecorded(tx, actor, appointment, ctx, now);
  });
}

/**
 * Anula una asistencia marcada por error (CIT-RN-15): solo OWNER/MANAGER, dentro de 24 h y con motivo. No borra nada:
 * la cita sigue COMPLETED, deja de contar como visita y queda un evento. Si se dio un sello (INC-05),
 * no se revierte solo: se corrige con el ajuste manual de sellos.
 */
export async function voidAttendance(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "attendance:void", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  const { reason } = parseInput(voidAttendanceSchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    if (before.attendanceVoidedAt) return before;
    if (!canVoidAttendance(before, now)) throw errors.precondition("Solo se anula una asistencia registrada en las últimas 24 horas.");
    const updated = await tx.appointment.update({
      where: { id },
      data: { attendanceVoidedAt: now, attendanceVoidedById: actor.userId, attendanceVoidReason: reason },
    });
    await recordEvent(tx, actor, { businessId, appointmentId: id, type: "ATTENDANCE_VOIDED", from: "COMPLETED", to: "COMPLETED", data: { reason } });
    // El sello de la cita (si lo hubo) no se revierte solo: la pantalla enlaza al ajuste manual (CIT-RN-15).
    await audit(tx, actor, { businessId, action: "appointment.attendance_voided", entityType: "appointment", entityId: id, metadata: { stampStatus: before.stampStatus }, ip: ctx.ip });
    return updated;
  });
}

/**
 * Vincular una visita atendida sin perfil (invitado o llegada sin cita) a un cliente registrado del negocio (INC-14,
 * CIT-17), dentro de los 30 días desde su inicio. Con la cita bloqueada (FOR UPDATE):
 * - el perfil debe ser de este negocio y no estar anonimizado (si no, NOT_FOUND, igual que otro negocio);
 * - se borran el nombre y el teléfono del invitado (minimización: la identidad ya está en el perfil; además lo
 *   exige el CHECK de identidad única de la cita);
 * - la visita pasa a contar en `customer_visits`/`customer_visit_days` (leen el perfil de la cita): ficha,
 *   indicadores y segmentos;
 * - NUNCA da un sello. Un invitado marcado NOT_APPLICABLE/GUEST vuelve a NONE para que "Dar sello" (misma clave
 *   `appt_<id>`) pueda ofrecerse, solo si es el día local de la cita (INC-05);
 * - historial: `UPDATED` con `customerChanged: true` (lo lee el recordatorio de INC-13) y `linked: true`.
 * Vincular dos veces al mismo cliente no cambia nada (doble toque); a otro cliente → PRECONDITION_FAILED.
 */
export async function linkAppointmentCustomer(actor: StaffActor, businessId: string, appointmentId: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  assertPermission(actor, "customer:read", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  const { profileId } = parseInput(linkCustomerSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const before = await lockAppointment(tx, businessId, id);
    const problem = linkCustomerProblem(before, now);
    if (problem === "HAS_CUSTOMER" && before.profileId === profileId) return before;
    if (problem === "NOT_COMPLETED") throw errors.precondition("Solo se vincula una visita atendida.");
    if (problem === "VOIDED") throw errors.precondition("La asistencia de esta visita fue anulada.");
    if (problem === "HAS_CUSTOMER") throw errors.precondition("Esta visita ya tiene un cliente.");
    if (problem === "TOO_OLD") throw errors.precondition(`Solo se vinculan visitas de los últimos ${LINK_CUSTOMER_WINDOW_DAYS} días.`);
    await assertProfileOfBusiness(tx, businessId, profileId);
    const updated = await tx.appointment.update({
      where: { id },
      data: { profileId, guestName: null, guestPhone: null, ...stampStateAfterLink(before) },
    });
    await recordEvent(tx, actor, { businessId, appointmentId: id, type: "UPDATED", data: { customerChanged: true, notesChanged: false, linked: true } });
    await audit(tx, actor, {
      businessId,
      action: "appointment.customer_linked",
      entityType: "appointment",
      entityId: id,
      // N-2 (revisión PO): ids solamente; la auditoría basta sola para revisar a qué perfil se vinculó.
      metadata: { profileId, isWalkIn: before.isWalkIn, guestPhoneCleared: before.guestPhone !== null },
      ip: ctx.ip,
    });
    return updated;
  });
}

// ───────────────────────── Lectura ─────────────────────────

/**
 * Filtro de barberos de la agenda (INC-12), en una sola consulta:
 * - `options`: los activos, los que tienen citas en el rango (aunque estén inactivos) y los pedidos que son del negocio.
 * - `selectedIds`: los pedidos que existen en el negocio. Los de otro negocio (o borrados) se ignoran; si no queda
 *   ninguno se ve a todos, igual que con "Todos".
 */
async function professionalFilterTx(tx: Tx, businessId: string, range: { start: Date; end: Date }, requested: string[]) {
  const options = await tx.professional.findMany({
    where: {
      businessId,
      OR: [
        { active: true },
        { appointments: { some: { startsAt: { gte: range.start, lt: range.end } } } },
        ...(requested.length ? [{ id: { in: requested } }] : []),
      ],
    },
    orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, active: true },
  });
  const known = new Set(options.map((p) => p.id));
  return { options, selectedIds: requested.filter((id) => known.has(id)) };
}

/**
 * "Mis citas" (INC-14, CIT-16): barbero vinculado al usuario y si la agenda abre filtrada en él. Sin barberos en la
 * URL y sin "Todos" explícito, un EMPLOYEE vinculado ve solo lo suyo. Es un filtro: puede ver a todos con un toque.
 */
async function myAgendaFilterTx(tx: Tx, actor: StaffActor, businessId: string, q: { requested: string[]; explicitAll: boolean }) {
  const mine = await myProfessionalTx(tx, actor, businessId);
  const myProfessionalId = mine?.active ? mine.id : null;
  const defaultMine = defaultsToMyAppointments(membershipFor(actor, businessId)?.role, mine);
  const requested = resolveAgendaProfessionals({ requested: q.requested, explicitAll: q.explicitAll, myProfessionalId, defaultMine });
  return { myProfessionalId, defaultMine, requested };
}

/** Nombre visible del cliente de una cita (registrado, anonimizado o invitado). */
function appointmentCustomerName(a: { guestName: string | null; profile: { displayName: string; anonymizedAt: Date | null } | null }) {
  return a.profile ? (a.profile.anonymizedAt ? "Cliente eliminado" : a.profile.displayName) : (a.guestName ?? "");
}

/**
 * Huella del rango visible de la agenda para la auto-actualización (INC-12): consulta ligera (un agregado, sin
 * cargar citas ni horarios) con los mismos filtros de la vista (semana o día) y los mismos barberos seleccionados.
 * Devuelve `"<cantidad>:<últimaModificación>"`: cambia cuando entra, se mueve, se confirma o se cancela una cita en
 * el rango, y se mantiene igual si nada cambió. Mismo permiso que ver la agenda.
 */
export async function getAgendaRevision(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(agendaRevisionSchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const timezone = await businessTimezone(tx, businessId);
    const date = q.date ?? todayIn(timezone, now);
    const range = q.view === "dia" ? localDayBounds(date, timezone) : localWeekBounds(weekDates(date)[0]!, timezone);
    const fromUrl = [...new Set([...(q.professionalId ? [q.professionalId.toLowerCase()] : []), ...q.professionalIds])];
    const mine = await myAgendaFilterTx(tx, actor, businessId, { requested: fromUrl, explicitAll: q.explicitAll });
    const { selectedIds } = await professionalFilterTx(tx, businessId, range, mine.requested);
    const agg = await tx.appointment.aggregate({
      where: { businessId, startsAt: { gte: range.start, lt: range.end }, ...(selectedIds.length ? { professionalId: { in: selectedIds } } : {}) },
      _count: { _all: true },
      _max: { updatedAt: true },
    });
    return `${agg._count._all}:${agg._max.updatedAt?.getTime() ?? 0}`;
  });
}

/** Agenda de un día local del negocio: barberos con sus turnos y días libres de ese día, y las citas. */
export async function getAgendaDay(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(agendaDaySchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const { timezone, currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, currency: true } });
    const stampMode = (await appointmentStampSettingsTx(tx, businessId)).mode;
    const today = todayIn(timezone, now);
    const date = q.date ?? today;
    const day = localDayBounds(date, timezone);
    const fromUrl = [...new Set([...(q.professionalId ? [q.professionalId.toLowerCase()] : []), ...q.professionalIds])];
    const mine = await myAgendaFilterTx(tx, actor, businessId, { requested: fromUrl, explicitAll: q.explicitAll });
    const { options, selectedIds } = await professionalFilterTx(tx, businessId, day, mine.requested);

    const appointments = await tx.appointment.findMany({
      where: { businessId, startsAt: { gte: day.start, lt: day.end }, ...(selectedIds.length ? { professionalId: { in: selectedIds } } : {}) },
      orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
      include: { profile: { select: { id: true, displayName: true, phone: true, anonymizedAt: true } } },
    });
    const professionals = selectedIds.length ? options.filter((p) => selectedIds.includes(p.id)) : options;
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
      stampMode,
      dayStart: day.start,
      dayEnd: day.end,
      options,
      selectedIds,
      myProfessionalId: mine.myProfessionalId,
      defaultMine: mine.defaultMine,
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
        customerName: appointmentCustomerName(a),
        customerPhone: a.profile ? (a.profile.anonymizedAt ? null : a.profile.phone) : a.guestPhone,
        isGuest: !a.profileId,
        guestName: a.guestName,
        guestPhone: a.guestPhone,
        isWalkIn: a.isWalkIn,
        bookedOnline: a.bookedOnline,
        recurring: a.seriesId !== null,
        attendanceVoided: Boolean(a.attendanceVoidedAt),
        updatedAt: a.updatedAt,
        // Sello por la cita (INC-05): "Dar sello" si corresponde; el motivo si se negó.
        stampStatus: a.stampStatus,
        stampProblem: a.stampStatus === "DENIED" || a.stampStatus === "NOT_APPLICABLE" ? appointmentStampProblemMessage(a.stampDenialReason) : null,
        canOfferStamp: canOfferStamp(stampMode, a, isAppointmentStampDay(a.startsAt, now, timezone)),
        stampWindowClosed: stampWindowClosed(stampMode, a, isAppointmentStampDay(a.startsAt, now, timezone)),
        // Qué se puede hacer ahora (null = permitido; si no, el motivo para mostrar el botón deshabilitado).
        completeProblem: transitionProblem(a.status, "COMPLETED", { startsAt: a.startsAt, now, timeZone: timezone }),
        noShowProblem: transitionProblem(a.status, "NO_SHOW", { startsAt: a.startsAt, now, timeZone: timezone }),
        completableFrom: completableFrom(a.startsAt),
        noShowFrom: noShowFrom(a.startsAt),
      })),
    };
  });
}

/**
 * Agenda de una semana local (INC-12): de lunes 00:00 a lunes siguiente 00:00 en la zona del negocio, con una
 * sola consulta de citas para todo el rango. Cada día trae sus citas (en orden), cuántas no canceladas hay y
 * qué barberos no atienden (sin turno o con día libre completo). Mismo permiso que la vista de día.
 */
export async function getAgendaWeek(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const q = parseInput(agendaWeekSchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const timezone = await businessTimezone(tx, businessId);
    const today = todayIn(timezone, now);
    const dates = weekDates(q.date ?? today);
    const range = localWeekBounds(dates[0]!, timezone);
    const mine = await myAgendaFilterTx(tx, actor, businessId, { requested: q.professionalIds, explicitAll: q.explicitAll });
    const { options, selectedIds } = await professionalFilterTx(tx, businessId, range, mine.requested);
    const professionals = selectedIds.length ? options.filter((p) => selectedIds.includes(p.id)) : options;
    const ids = professionals.map((p) => p.id);

    const appointments = await tx.appointment.findMany({
      where: { businessId, startsAt: { gte: range.start, lt: range.end }, ...(selectedIds.length ? { professionalId: { in: selectedIds } } : {}) },
      orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        professionalId: true,
        serviceName: true,
        startsAt: true,
        endsAt: true,
        status: true,
        isWalkIn: true,
        attendanceVoidedAt: true,
        guestName: true,
        profile: { select: { displayName: true, anonymizedAt: true } },
      },
    });
    const shifts = await tx.professionalSchedule.findMany({
      where: { businessId, professionalId: { in: ids } },
      select: { professionalId: true, weekday: true, startMinute: true, endMinute: true },
    });
    const timeOff = await tx.professionalTimeOff.findMany({
      where: { businessId, professionalId: { in: ids }, startsAt: { lt: range.end }, endsAt: { gt: range.start } },
      select: { professionalId: true, startsAt: true, endsAt: true },
    });

    const names = new Map(options.map((p) => [p.id, p.name]));
    const rows = appointments.map((a) => ({
      id: a.id,
      professionalId: a.professionalId,
      professionalName: names.get(a.professionalId) ?? "",
      serviceName: a.serviceName,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      status: a.status,
      isWalkIn: a.isWalkIn,
      attendanceVoided: Boolean(a.attendanceVoidedAt),
      isGuest: !a.profile,
      customerFirstName: a.profile?.anonymizedAt ? appointmentCustomerName(a) : firstName(appointmentCustomerName(a)),
    }));
    const byDay = groupByLocalDay(rows, dates, timezone);
    // "Libre" y "Nadie atiende" solo con los barberos activos mostrados (revisión PO B-1): un inactivo que aparece
    // por tener citas no cuenta como que atiende ni se lista como libre.
    const schedule = professionals.map((p) => ({
      ...p,
      weekdays: shifts.filter((s) => s.professionalId === p.id),
      timeOff: timeOff.filter((o) => o.professionalId === p.id).map((o) => ({ start: o.startsAt, end: o.endsAt })),
    }));
    const attending = schedule.filter((p) => p.active);

    return {
      timezone,
      today,
      weekStart: dates[0]!,
      weekEnd: dates[6]!,
      rangeStart: range.start,
      rangeEnd: range.end,
      options,
      selectedIds,
      myProfessionalId: mine.myProfessionalId,
      defaultMine: mine.defaultMine,
      professionals,
      days: dates.map((date) => {
        const list = byDay.get(date) ?? [];
        const off = attending
          .map((p) => ({ id: p.id, name: p.name, kind: professionalDayOff(date, timezone, p) }))
          .filter((x): x is { id: string; name: string; kind: DayOffKind } => x.kind !== null);
        return {
          date,
          isToday: date === today,
          appointments: list,
          count: list.filter((a) => a.status !== "CANCELLED").length,
          off,
          // Ninguno de los barberos activos mostrados atiende ese día (sin activos mostrados no se marca).
          closed: attending.length > 0 && off.length === attending.length,
        };
      }),
    };
  });
}

/** Datos para el formulario de reserva: barberos y servicios activos y el rango de fechas reservable. */
export async function getBookingSetup(actor: StaffActor, businessId: string, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    return bookingSetupTx(tx, businessId, now);
  });
}

/** Catálogo activo y ventana de reserva (dentro de withTenant del negocio). */
export async function bookingSetupTx(tx: Tx, businessId: string, now: Date) {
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
}

/** Una cita (para reprogramarla o editarla). */
export async function getAppointment(actor: StaffActor, businessId: string, appointmentId: string, now: Date = new Date()) {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const a = await tx.appointment.findFirst({
      where: { id, businessId },
      include: {
        profile: { select: { displayName: true, phone: true, anonymizedAt: true } },
        professional: { select: { name: true } },
        events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    });
    if (!a) throw errors.notFound("La cita");
    const timezone = await businessTimezone(tx, businessId);
    const stampMode = (await appointmentStampSettingsTx(tx, businessId)).mode;
    // Sello por la cita (INC-05): se busca en el libro mayor por la clave fija, para enlazar al ajuste manual.
    const stamp = await tx.stampTransaction.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey: appointmentStampKey(a.id) } },
      select: { id: true, cardId: true, createdAt: true },
    });
    const { profile, professional, events, ...appointment } = a;
    return {
      ...appointment,
      timezone,
      date: utcToZoned(a.startsAt, timezone).date,
      professionalName: professional.name,
      customerName: profile ? (profile.anonymizedAt ? "Cliente eliminado" : profile.displayName) : (a.guestName ?? ""),
      customerPhone: profile ? (profile.anonymizedAt ? null : profile.phone) : a.guestPhone,
      canVoidAttendance: canVoidAttendance(a, now),
      // INC-14 (CIT-17): null = se puede vincular a un cliente; si no, el motivo.
      linkCustomerProblem: linkCustomerProblem(a, now),
      isStampDay: isAppointmentStampDay(a.startsAt, now, timezone),
      stampMode,
      canOfferStamp: canOfferStamp(stampMode, a, isAppointmentStampDay(a.startsAt, now, timezone)),
      stampWindowClosed: stampWindowClosed(stampMode, a, isAppointmentStampDay(a.startsAt, now, timezone)),
      stampProblem: a.stampStatus === "DENIED" || a.stampStatus === "NOT_APPLICABLE" ? appointmentStampProblemMessage(a.stampDenialReason) : null,
      appointmentStamp: stamp,
      series: await seriesInfoTx(tx, businessId, a),
      /** Hasta cuándo se puede mover (una recurrente lejana pasa de la ventana normal). */
      rescheduleWindowDays: rescheduleWindowDays(a.startsAt, now),
      events: events.map((e) => ({ id: e.id, type: e.type, fromStatus: e.fromStatus, toStatus: e.toStatus, actorName: e.actorName, data: e.data, createdAt: e.createdAt })),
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
    return findSlotsTx(tx, businessId, q, now);
  });
}

/** Misma consulta para el personal y para el enlace público (dentro de withTenant del negocio). */
export async function findSlotsTx(
  tx: Tx,
  businessId: string,
  q: { serviceId: string; date: string; professionalId?: string; excludeAppointmentId?: string },
  now: Date,
) {
  const service = await tx.catalogService.findFirst({ where: { id: q.serviceId, businessId }, select: { active: true, durationMinutes: true } });
  if (!service) throw errors.notFound("El servicio");
  const professionals = await tx.professional.findMany({
    where: { businessId, ...(q.professionalId ? { id: q.professionalId } : { active: true }) },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, active: true },
  });
  if (q.professionalId && professionals.length === 0) throw errors.notFound("El profesional");
  const timezone = await businessTimezone(tx, businessId);
  const current = q.excludeAppointmentId ? await tx.appointment.findFirst({ where: { id: q.excludeAppointmentId, businessId }, select: { startsAt: true } }) : null;
  const windowDays = current ? rescheduleWindowDays(current.startsAt, now) : BOOKING_WINDOW_DAYS;
  const options = [];
  for (const p of professionals) {
    const a = await computeAvailabilityTx(tx, { businessId, timezone, professional: p, service, date: q.date, now, excludeAppointmentId: q.excludeAppointmentId });
    const slots = a.slots.filter((s) => bookingWindowProblem(s, now, windowDays) === null);
    options.push({ professionalId: p.id, professionalName: p.name, slots, unavailableReason: a.unavailableReason });
  }
  return { date: q.date, timezone, durationMinutes: service.durationMinutes, options };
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
