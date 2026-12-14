/**
 * Sello al completar una cita (INC-05). Un solo sistema de puntos: se usa el mismo núcleo que la caja
 * (`addStampTx`: tarjeta bloqueada, reglas del programa, libro mayor `stamp_transactions`, outbox de wallets
 * en la misma transacción) con la clave fija `appt_<id>`, así que hay **un sello por cita, siempre**.
 *
 * Orden de bloqueo: cita (FOR UPDATE) → programa (solo si se emite una tarjeta) → tarjeta. Una negación
 * (enfriamiento, máximo diario, recompensa pendiente, programa o tarjeta inactivos) NO deshace la asistencia:
 * se guarda en la cita (`stamp_status` = DENIED + motivo) y se puede reintentar con la misma clave.
 */
import type { Appointment, AppointmentStampMode, AppointmentStampStatus } from "@/generated/prisma/client";
import { assertPermission, can, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { issueCardTx } from "@/server/modules/cards/service";
import { programAvailability } from "@/server/modules/loyalty/domain";
import { addStampTx, idempotencyKeySchema } from "@/server/modules/loyalty/service";
import {
  APPOINTMENT_STAMP_PROBLEM_MESSAGE,
  appointmentStampKey,
  appointmentStampProblemMessage,
  attendanceStampAction,
  DEFAULT_APPOINTMENT_STAMP_MODE,
  isAppointmentStampDay,
  isNotApplicable,
  pickAppointmentProgram,
  stampBlocker,
  type AppointmentStampProblem,
} from "./appointment-stamps";
import { appointmentStampSettingsSchema } from "./schemas";
import { assertModuleEnabled, moduleEnabled } from "./service";
import { localDayBounds, todayIn } from "./scheduling";
import { businessTimezone, lockAppointment } from "./tx-helpers";

export interface AppointmentStampSettings {
  mode: AppointmentStampMode;
  programId: string | null;
  autoIssueCard: boolean;
}

export interface AppointmentStampOutcome {
  status: AppointmentStampStatus;
  /** Código del motivo si no se dio (ver APPOINTMENT_STAMP_PROBLEM_MESSAGE). */
  reason: AppointmentStampProblem | null;
  /** El sello ya existía (misma clave): no se sumó otro. */
  replayed: boolean;
  transactionId: string | null;
  stampCount: number | null;
  stampsRequired: number | null;
  rewardUnlocked: boolean;
}

export async function appointmentStampSettingsTx(tx: Tx, businessId: string): Promise<AppointmentStampSettings> {
  const s = await tx.businessSettings.findUnique({
    where: { businessId },
    select: { appointmentStampMode: true, appointmentProgramId: true, appointmentAutoIssueCard: true },
  });
  return {
    mode: s?.appointmentStampMode ?? DEFAULT_APPOINTMENT_STAMP_MODE,
    programId: s?.appointmentProgramId ?? null,
    autoIssueCard: s?.appointmentAutoIssueCard ?? false,
  };
}

async function saveOutcome(
  tx: Tx,
  appointment: Appointment,
  data: { status: AppointmentStampStatus; reason: AppointmentStampProblem | null; transactionId: string | null },
): Promise<Appointment> {
  return tx.appointment.update({
    where: { id: appointment.id },
    data: { stampStatus: data.status, stampDenialReason: data.reason, stampTransactionId: data.transactionId, stampAttemptedAt: new Date() },
  });
}

/** Tarjeta ACTIVA del perfil en el programa de citas, o el motivo por el que no hay (emite una si está configurado). */
async function resolveCard(
  tx: Tx,
  actor: StaffActor,
  businessId: string,
  profileId: string,
  settings: AppointmentStampSettings,
  ctx: RequestContext,
): Promise<{ cardId: string } | { problem: AppointmentStampProblem }> {
  const active = settings.programId
    ? []
    : (await tx.loyaltyProgram.findMany({ where: { businessId, status: "ACTIVE" }, select: { id: true } })).map((p) => p.id);
  const picked = pickAppointmentProgram(settings.programId, active);
  if ("problem" in picked) return picked;
  const programId = picked.programId;

  const find = () => tx.loyaltyCard.findFirst({ where: { businessId, programId, profileId, status: "ACTIVE" }, select: { id: true } });
  const card = await find();
  if (card) return { cardId: card.id };
  if (!settings.autoIssueCard) return { problem: "NO_CARD" };

  // Emisión: bloquea el programa (cupo maxCards, igual que el alta pública) y vuelve a buscar la tarjeta,
  // por si otra cita del mismo cliente la emitió mientras tanto.
  const locked = await tx.$queryRaw<{ status: string; starts_at: Date; ends_at: Date | null; max_cards: number | null; card_expiry_days: number | null }[]>`
    SELECT status, starts_at, ends_at, max_cards, card_expiry_days FROM loyalty_programs
     WHERE id = ${programId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  const p = locked[0];
  if (!p) return { problem: "NO_PROGRAM" };
  const again = await find();
  if (again) return { cardId: again.id };
  const unavailable = programAvailability({ status: p.status as never, startsAt: p.starts_at, endsAt: p.ends_at }, new Date());
  if (unavailable) return { problem: unavailable };
  if (p.max_cards !== null && (await tx.loyaltyCard.count({ where: { programId } })) >= p.max_cards) return { problem: "MAX_CARDS" };
  const issued = await issueCardTx(tx, { businessId, programId, profileId, cardExpiryDays: p.card_expiry_days });
  await audit(tx, actor, {
    businessId,
    action: "card.issued",
    entityType: "card",
    entityId: issued.id,
    metadata: { programId, source: "appointment" },
    ip: ctx.ip,
  });
  return { cardId: issued.id };
}

/**
 * Intenta dar el sello de una cita ya bloqueada (FOR UPDATE) por quien llama. Idempotente: si el sello con
 * la clave `appt_<id>` ya existe, no suma otro (replayed). Guarda el resultado en la cita.
 * No valida permisos: lo hace quien llama.
 */
export async function grantAppointmentStampTx(
  tx: Tx,
  actor: StaffActor,
  appointment: Appointment,
  settings: AppointmentStampSettings,
  ctx: RequestContext,
): Promise<{ appointment: Appointment; outcome: AppointmentStampOutcome }> {
  const businessId = appointment.businessId;
  const idempotencyKey = parseInput(idempotencyKeySchema, appointmentStampKey(appointment.id));
  const base = { replayed: false, transactionId: null, stampCount: null, stampsRequired: null, rewardUnlocked: false };

  // Ya sellada (aunque la tarjeta haya cambiado después, p. ej. NEW_CARD tras canjear): nunca otro sello.
  const previous = await tx.stampTransaction.findUnique({ where: { businessId_idempotencyKey: { businessId, idempotencyKey } } });
  if (previous) {
    const updated =
      appointment.stampStatus === "GRANTED" && appointment.stampTransactionId === previous.id
        ? appointment
        : await saveOutcome(tx, appointment, { status: "GRANTED", reason: null, transactionId: previous.id });
    return { appointment: updated, outcome: { ...base, status: "GRANTED", reason: null, replayed: true, transactionId: previous.id } };
  }

  let problem: AppointmentStampProblem | null = null;
  const profile = appointment.profileId
    ? await tx.customerBusinessProfile.findFirst({ where: { id: appointment.profileId, businessId }, select: { id: true, anonymizedAt: true } })
    : null;
  if (!profile) problem = "GUEST";
  else if (profile.anonymizedAt) problem = "CUSTOMER_DELETED";

  let cardId: string | null = null;
  if (!problem) {
    const r = await resolveCard(tx, actor, businessId, profile!.id, settings, ctx);
    if ("problem" in r) problem = r.problem;
    else cardId = r.cardId;
  }

  if (cardId) {
    const attempt = await addStampTx(tx, actor, businessId, { cardId, idempotencyKey, appointmentId: appointment.id }, ctx, { onDenial: "return" });
    if (attempt.ok) {
      const { result } = attempt;
      const updated = await saveOutcome(tx, appointment, { status: "GRANTED", reason: null, transactionId: result.transactionId });
      return {
        appointment: updated,
        outcome: {
          status: "GRANTED",
          reason: null,
          replayed: result.replayed,
          transactionId: result.transactionId,
          stampCount: result.stampCount,
          stampsRequired: result.stampsRequired,
          rewardUnlocked: result.rewardUnlocked,
        },
      };
    }
    problem = attempt.denial;
  }

  const status: AppointmentStampStatus = isNotApplicable(problem!) ? "NOT_APPLICABLE" : "DENIED";
  const updated = await saveOutcome(tx, appointment, { status, reason: problem, transactionId: null });
  await audit(tx, actor, {
    businessId,
    action: "appointment.stamp_denied",
    entityType: "appointment",
    entityId: appointment.id,
    metadata: { reason: problem },
    ip: ctx.ip,
  });
  return { appointment: updated, outcome: { ...base, status, reason: problem } };
}

/**
 * Gancho de asistencia (lo llama `afterAttendanceRecorded`, en la misma transacción que la completó).
 * AUTO → sella aquí mismo; OFFER → nada (la pantalla ofrece "Dar sello"); OFF → nada.
 * Invitados: NOT_APPLICABLE en AUTO y OFFER (no tienen tarjeta).
 */
export async function onAttendanceRecordedTx(
  tx: Tx,
  actor: StaffActor,
  appointment: Appointment,
  ctx: RequestContext,
  now: Date = new Date(),
): Promise<Appointment> {
  const settings = await appointmentStampSettingsTx(tx, appointment.businessId);
  const action = attendanceStampAction(settings.mode, can(actor, "stamp:create", appointment.businessId));
  if (action === "NOTHING" || appointment.stampStatus === "GRANTED") return appointment;
  const blocker = stampBlocker(appointment);
  if (blocker === "GUEST") return saveOutcome(tx, appointment, { status: "NOT_APPLICABLE", reason: "GUEST", transactionId: null });
  if (blocker !== null || action === "OFFER") return appointment;
  // B-1: fuera del día local de la cita (p. ej. completada 30 min antes de una cita a las 00:10) no se sella.
  if (!isAppointmentStampDay(appointment.startsAt, now, await businessTimezone(tx, appointment.businessId))) {
    return saveOutcome(tx, appointment, { status: "NOT_APPLICABLE", reason: "OUT_OF_DAY", transactionId: null });
  }
  return (await grantAppointmentStampTx(tx, actor, appointment, settings, ctx)).appointment;
}

/**
 * "Dar sello" (un toque, modo OFFER) o reintento tras una negación (cualquier modo salvo OFF).
 * Misma clave que el modo AUTO: dos toques o dos dispositivos dan un solo sello (el segundo, replayed).
 */
export async function stampAppointment(
  actor: StaffActor,
  businessId: string,
  appointmentId: string,
  ctx: RequestContext,
  now: Date = new Date(),
): Promise<AppointmentStampOutcome> {
  assertPermission(actor, "stamp:create", businessId);
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  await enforceRateLimit(`stamp:${actor.userId}`, 60, 60);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const appointment = await lockAppointment(tx, businessId, id);
    const settings = await appointmentStampSettingsTx(tx, businessId);
    if (appointment.stampStatus !== "GRANTED") {
      if (settings.mode === "OFF") throw errors.precondition("El sello por cita está desactivado en este negocio.");
      const blocker = stampBlocker(appointment);
      if (blocker === "NOT_COMPLETED") throw errors.precondition("Solo se sella una cita atendida.");
      if (blocker === "VOIDED") throw errors.precondition("La asistencia de esta cita fue anulada.");
      // B-1: un reintento otro día se saltaría el máximo diario del día de la visita.
      if (!isAppointmentStampDay(appointment.startsAt, now, await businessTimezone(tx, businessId))) {
        throw errors.precondition(APPOINTMENT_STAMP_PROBLEM_MESSAGE.OUT_OF_DAY);
      }
    }
    return (await grantAppointmentStampTx(tx, actor, appointment, settings, ctx)).outcome;
  });
}

/** Mensaje para mostrar cuando el sello no se dio. */
export function stampOutcomeMessage(outcome: Pick<AppointmentStampOutcome, "reason">): string {
  return appointmentStampProblemMessage(outcome.reason);
}

// ───────────────────────── Configuración (Barbería) ─────────────────────────

/** Configuración y programas elegibles. La lee cualquiera que vea la agenda (decide si mostrar "Dar sello"). */
export async function getAppointmentStampSettings(actor: StaffActor, businessId: string) {
  assertPermission(actor, "appointment:read", businessId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const settings = await appointmentStampSettingsTx(tx, businessId);
    const programs = await tx.loyaltyProgram.findMany({
      where: { businessId, OR: [{ status: "ACTIVE" }, ...(settings.programId ? [{ id: settings.programId }] : [])] },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, status: true },
    });
    return { ...settings, programs };
  });
}

/** Solo OWNER/MANAGER (business:update). El programa debe ser de este negocio (si no, NOT_FOUND) y estar ACTIVO. */
export async function updateAppointmentStampSettings(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "business:update", businessId);
  const data = parseInput(appointmentStampSettingsSchema, input);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    if (data.programId) {
      const program = await tx.loyaltyProgram.findFirst({ where: { id: data.programId, businessId }, select: { status: true } });
      if (!program) throw errors.notFound("El programa");
      if (program.status !== "ACTIVE") {
        throw new AppError("VALIDATION", "Elige un programa activo.", { programId: ["Elige un programa activo."] });
      }
    }
    const values = { appointmentStampMode: data.mode, appointmentProgramId: data.programId ?? null, appointmentAutoIssueCard: data.autoIssueCard };
    await tx.businessSettings.upsert({ where: { businessId }, create: { businessId, ...values }, update: values });
    await audit(tx, actor, {
      businessId,
      action: "business.appointment_stamp_settings",
      entityType: "business",
      entityId: businessId,
      metadata: { mode: data.mode, programId: data.programId ?? null, autoIssueCard: data.autoIssueCard },
      ip: ctx.ip,
    });
    return appointmentStampSettingsTx(tx, businessId);
  });
}

// ───────────────────────── Caja (escanear) ─────────────────────────

/**
 * ¿El cliente ya recibió hoy (día local del negocio) el sello de una cita? Para el aviso suave de la
 * pantalla de escaneo (evitar el doble sello caja + cita). No bloquea nada. false si el módulo está apagado.
 */
export async function hasAppointmentStampToday(actor: StaffActor, businessId: string, profileId: string, now: Date = new Date()): Promise<boolean> {
  assertPermission(actor, "card:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    if (!(await moduleEnabled(tx, businessId))) return false;
    const timezone = await businessTimezone(tx, businessId);
    const day = localDayBounds(todayIn(timezone, now), timezone);
    const n = await tx.appointment.count({
      where: { businessId, profileId: id, stampStatus: "GRANTED", startsAt: { gte: day.start, lt: day.end } },
    });
    return n > 0;
  });
}
