/**
 * Recordatorio de cita por wa.me (INC-13, CIT-18). Reglas puras en `reminder.ts`.
 *
 * - Permiso: `appointment:manage` (quien gestiona citas: OWNER, MANAGER y EMPLOYEE; el super admin no opera).
 * - "Abrir" no es enviar: se registra en el historial de la cita (`appointment_events`, REMINDER_OPENED, solo
 *   inserción) y en la auditoría, SIN el teléfono ni el texto. Abrir otra vez agrega otro evento.
 * - No toca campañas, destinatarios ni consentimiento: no cuenta para el límite de frecuencia y el teléfono de
 *   invitado no se copia a ningún perfil (N-8).
 */
import type { Appointment } from "@/generated/prisma/client";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { waMeUrl } from "@/server/modules/messaging/composer-domain";
import { formatPhone } from "@/server/modules/messaging/phone";
import { recordEvent } from "./agenda-service";
import { renderReminder, reminderPhone, reminderProblemMessage, reminderTimingProblem, type ReminderProblem } from "./reminder";
import { assertModuleEnabled } from "./service";
import { lockAppointment } from "./tx-helpers";

type Prepared =
  | { ok: true; e164: string; whatsappLikely: boolean; source: "PROFILE" | "GUEST"; text: string }
  | { ok: false; problem: ReminderProblem };

/** Revalida la cita y arma el mensaje. No escribe nada. */
async function prepareTx(
  tx: Tx,
  businessId: string,
  a: Pick<Appointment, "status" | "startsAt" | "profileId" | "guestName" | "guestPhone" | "serviceName" | "professionalId">,
  now: Date,
): Promise<Prepared> {
  const timing = reminderTimingProblem(a, now);
  if (timing) return { ok: false, problem: timing };
  const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true, phone: true, address: true, country: true, timezone: true } });
  const profile = a.profileId
    ? await tx.customerBusinessProfile.findFirst({ where: { id: a.profileId, businessId }, select: { displayName: true, phoneE164: true, anonymizedAt: true } })
    : null;
  const phone = reminderPhone({ profile, guestPhone: a.guestPhone, country: business.country });
  if (!phone.ok) return { ok: false, problem: phone.problem };
  const excluded = await tx.contactExclusion.findFirst({ where: { businessId, phoneE164: phone.e164, removedAt: null }, select: { id: true } });
  if (excluded) return { ok: false, problem: "NO_CONTACT" };
  const professional = await tx.professional.findFirst({ where: { id: a.professionalId, businessId }, select: { name: true } });
  const text = renderReminder({
    customerName: profile ? profile.displayName : (a.guestName ?? ""),
    businessName: business.name,
    serviceName: a.serviceName,
    professionalName: professional?.name ?? "",
    startsAt: a.startsAt,
    timezone: business.timezone,
    country: business.country,
    businessAddress: business.address,
    businessPhone: business.phone,
  });
  return { ok: true, e164: phone.e164, whatsappLikely: phone.whatsappLikely, source: phone.source, text };
}

export type ReminderStaleReason = "RESCHEDULED" | "CUSTOMER_CHANGED";

/**
 * Último recordatorio abierto y si quedó desactualizado (revisión PO B-1): hay un RESCHEDULED o un UPDATED con
 * `customerChanged` posterior (orden del historial: created_at, id). Cambiar solo las notas no lo desactualiza.
 */
export function lastReminderState<E extends { type: string; data: unknown }>(events: readonly E[]): { last: E | null; stale: ReminderStaleReason | null } {
  let last: E | null = null;
  let stale: ReminderStaleReason | null = null;
  for (const e of events) {
    if (e.type === "REMINDER_OPENED") {
      last = e;
      stale = null;
    } else if (last && e.type === "RESCHEDULED") {
      stale = "RESCHEDULED";
    } else if (last && e.type === "UPDATED" && (e.data as { customerChanged?: unknown } | null)?.customerChanged === true) {
      stale = "CUSTOMER_CHANGED";
    }
  }
  return { last, stale };
}

/** Vista previa para la ficha de la cita: texto, destino, problema (si lo hay) y el último recordatorio abierto. */
export async function getAppointmentReminder(actor: StaffActor, businessId: string, appointmentId: string, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const a = await tx.appointment.findFirst({ where: { id, businessId } });
    if (!a) throw errors.notFound("La cita");
    const p = await prepareTx(tx, businessId, a, now);
    const events = await tx.appointmentEvent.findMany({
      where: { businessId, appointmentId: id, type: { in: ["REMINDER_OPENED", "RESCHEDULED", "UPDATED"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { type: true, data: true, createdAt: true, actorName: true },
    });
    const { last, stale } = lastReminderState(events);
    return {
      eligible: p.ok,
      problem: p.ok ? null : p.problem,
      problemMessage: p.ok ? null : reminderProblemMessage(p.problem),
      text: p.ok ? p.text : null,
      phoneLabel: p.ok ? formatPhone(p.e164) : null,
      source: p.ok ? p.source : null,
      landline: p.ok ? !p.whatsappLikely : false,
      lastOpenedAt: last?.createdAt ?? null,
      lastOpenedByName: last?.actorName ?? null,
      /** B-1: la cita se reprogramó o cambió de cliente después del último recordatorio abierto. */
      lastOpenedStale: stale,
    };
  });
}

/**
 * "Enviar recordatorio por WhatsApp": revalida (estado, inicio, teléfono, "no contactar") con la cita bloqueada,
 * registra el evento y la auditoría, y devuelve el enlace de wa.me. Si no se puede, PRECONDITION_FAILED con el motivo.
 */
export async function openAppointmentReminder(actor: StaffActor, businessId: string, appointmentId: string, ctx: RequestContext, now: Date = new Date()) {
  assertPermission(actor, "appointment:manage", businessId);
  const id = parseInput(uuidSchema, appointmentId);
  return withTenant(businessId, async (tx) => {
    await assertModuleEnabled(tx, businessId);
    const a = await lockAppointment(tx, businessId, id);
    const p = await prepareTx(tx, businessId, a, now);
    if (!p.ok) throw errors.precondition(reminderProblemMessage(p.problem));
    const previous = await tx.appointmentEvent.count({ where: { businessId, appointmentId: id, type: "REMINDER_OPENED" } });
    await recordEvent(tx, actor, { businessId, appointmentId: id, type: "REMINDER_OPENED", data: { source: p.source } });
    await audit(tx, actor, {
      businessId,
      action: "appointment.reminder_opened",
      entityType: "appointment",
      entityId: id,
      metadata: { source: p.source, repeat: previous > 0 },
      ip: ctx.ip,
    });
    return { url: waMeUrl(p.e164, p.text), repeat: previous > 0 };
  });
}
