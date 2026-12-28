"use server";

import type { Appointment } from "@/generated/prisma/client";
import type { ActionNotice } from "@/components/ui/action-form";
import { t } from "@/i18n";
import { AppError, type ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import {
  cancelAppointment,
  completeAppointment,
  confirmAppointment,
  createAppointment,
  findSlots,
  getAgendaRevision,
  getAppointment,
  linkAppointmentCustomer,
  markNoShow,
  registerWalkIn,
  rescheduleAppointment,
  searchAgendaCustomers,
  updateAppointment,
  voidAttendance,
} from "@/server/modules/barbershop/agenda-service";
import { stampAppointment, stampOutcomeMessage } from "@/server/modules/barbershop/appointment-stamp-service";
import { appointmentStampProblemMessage } from "@/server/modules/barbershop/appointment-stamps";
import { cancelAppointmentSeries, previewAppointmentSeries } from "@/server/modules/barbershop/series-service";
import { openAppointmentReminder } from "@/server/modules/barbershop/reminder-service";
import { runAction } from "@/server/web/action";
import { requestContext, requireBusiness } from "@/server/web/session";

/** El businessId sale del slug + membresía, nunca del formulario. */
async function scope(slug: string) {
  const b = await requireBusiness(slug);
  return { actor: b.actor, businessId: b.businessId, ctx: await requestContext() };
}

/** Respuesta serializable para el cliente: a qué día volver en la agenda (fecha local del negocio). */
async function agendaTarget(actor: Awaited<ReturnType<typeof scope>>["actor"], businessId: string, appointmentId: string) {
  const a = await getAppointment(actor, businessId, appointmentId);
  return { date: a.date, professionalId: a.professionalId };
}

/** Aviso (no bloqueante) si el sello automático de la asistencia se negó: la visita sí quedó registrada. */
function stampNotice(a: Appointment): ActionNotice {
  if (a.stampStatus !== "DENIED") return {};
  return { notice: t.agenda.stampNotice.replace("{r}", appointmentStampProblemMessage(a.stampDenialReason)) };
}

/**
 * Huella del rango visible de la agenda para la auto-actualización: el cliente la consulta cada pocos segundos y
 * refresca la vista (sin recargar la página) solo cuando cambia. Mismos filtros que la vista mostrada.
 */
export async function agendaRevisionAction(
  slug: string,
  input: { view: "semana" | "dia"; date?: string; professionalId?: string; professionalIds?: string[]; explicitAll?: boolean },
) {
  return runAction("agenda_revision", async () => {
    const { actor, businessId } = await scope(slug);
    return { rev: await getAgendaRevision(actor, businessId, input) };
  });
}

export async function findSlotsAction(slug: string, input: { serviceId: string; date: string; professionalId?: string; excludeAppointmentId?: string }) {
  return runAction("find_slots", async () => {
    const { actor, businessId } = await scope(slug);
    const r = await findSlots(actor, businessId, input);
    return { ...r, options: r.options.map((o) => ({ ...o, slots: o.slots.map((s) => s.toISOString()) })) };
  });
}

/** Citas recurrentes: cuántas se crearán y qué fechas se omiten, antes de guardar. */
export async function previewSeriesAction(slug: string, input: { serviceId: string; professionalId: string; startsAt: string; repeatWeeks: string; repeatMonths: string }) {
  return runAction("preview_appointment_series", async () => {
    const { actor, businessId } = await scope(slug);
    return previewAppointmentSeries(actor, businessId, input);
  });
}

/** Cancela esta cita y las siguientes de su serie. */
export async function cancelSeriesAction(slug: string, appointmentId: string, expected: ExpectedAppointment, form: FormData) {
  return runAction("cancel_appointment_series", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await cancelAppointmentSeries(actor, businessId, appointmentId, { ...formToObject(form), ...expected }, ctx);
  });
}

export async function searchAgendaCustomersAction(slug: string, q: string) {
  return runAction("search_agenda_customers", async () => {
    const { actor, businessId } = await scope(slug);
    return searchAgendaCustomers(actor, businessId, { q });
  });
}

export async function createAppointmentAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("create_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const a = await createAppointment(actor, businessId, formToObject(form), ctx);
    return agendaTarget(actor, businessId, a.id);
  });
}

export async function rescheduleAppointmentAction(slug: string, appointmentId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("reschedule_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const a = await rescheduleAppointment(actor, businessId, appointmentId, formToObject(form), ctx);
    return agendaTarget(actor, businessId, a.id);
  });
}

export async function updateAppointmentAction(slug: string, appointmentId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateAppointment(actor, businessId, appointmentId, formToObject(form), ctx);
  });
}

/** INC-14 (CIT-17): vincular una visita sin registro a un cliente. Nunca da sello (luego, "Dar sello" si es hoy). */
export async function linkAppointmentCustomerAction(slug: string, appointmentId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("link_appointment_customer", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await linkAppointmentCustomer(actor, businessId, appointmentId, formToObject(form), ctx);
  });
}

/** Lo que la pantalla mostraba: si la cita cambió mientras tanto, el servicio responde CONFLICT. */
export type ExpectedAppointment = { expectedStatus: string; expectedStartsAt: string };

export async function confirmAppointmentAction(slug: string, appointmentId: string, expected: ExpectedAppointment) {
  return runAction("confirm_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await confirmAppointment(actor, businessId, appointmentId, expected, ctx);
  });
}

export async function cancelAppointmentAction(slug: string, appointmentId: string, expected: ExpectedAppointment, form: FormData) {
  return runAction("cancel_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await cancelAppointment(actor, businessId, appointmentId, { ...formToObject(form), ...expected }, ctx);
  });
}

export async function completeAppointmentAction(slug: string, appointmentId: string, expected: ExpectedAppointment) {
  return runAction("complete_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return stampNotice(await completeAppointment(actor, businessId, appointmentId, expected, ctx));
  });
}

export async function markNoShowAction(slug: string, appointmentId: string, expected: ExpectedAppointment) {
  return runAction("mark_no_show", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await markNoShow(actor, businessId, appointmentId, expected, ctx);
  });
}

export async function registerWalkInAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("register_walk_in", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const a = await registerWalkIn(actor, businessId, formToObject(form), ctx);
    return { ...(await agendaTarget(actor, businessId, a.id)), ...stampNotice(a) };
  });
}

export async function voidAttendanceAction(slug: string, appointmentId: string, form: FormData) {
  return runAction("void_attendance", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await voidAttendance(actor, businessId, appointmentId, formToObject(form), ctx);
  });
}

/**
 * "Dar sello" (un toque). El resultado se guarda en la cita aunque se niegue; la negación se muestra como
 * error para que el toast explique el motivo (el reintento usa la misma clave y no duplica).
 */
export async function stampAppointmentAction(slug: string, appointmentId: string, _?: ActionResult<unknown> | null, __?: FormData) {
  return runAction("stamp_appointment", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const outcome = await stampAppointment(actor, businessId, appointmentId, ctx);
    if (outcome.status !== "GRANTED") throw new AppError("PRECONDITION_FAILED", stampOutcomeMessage(outcome));
    return { replayed: outcome.replayed, rewardUnlocked: outcome.rewardUnlocked };
  });
}

/** Recordatorio por WhatsApp (INC-13): revalida, registra el evento y devuelve el enlace de wa.me. */
export async function openReminderAction(slug: string, appointmentId: string) {
  return runAction("open_appointment_reminder", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    const r = await openAppointmentReminder(actor, businessId, appointmentId, ctx);
    return { url: r.url };
  });
}
