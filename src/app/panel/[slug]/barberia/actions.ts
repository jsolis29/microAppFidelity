"use server";

import type { ActionNotice } from "@/components/ui/action-form";
import { t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import {
  createCatalogService,
  createProfessional,
  setCatalogServiceActive,
  setProfessionalActive,
  updateCatalogService,
  updateProfessional,
} from "@/server/modules/barbershop/service";
import { updateAppointmentStampSettings } from "@/server/modules/barbershop/appointment-stamp-service";
import { setBookingLink } from "@/server/modules/barbershop/booking-link";
import { addTimeOff, removeTimeOff, replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import type { AffectedAppointments } from "@/server/modules/barbershop/tx-helpers";
import { runAction } from "@/server/web/action";
import { requestContext, requireBusiness } from "@/server/web/session";

/** El businessId sale del slug + membresía, nunca del formulario. */
async function scope(slug: string) {
  const b = await requireBusiness(slug);
  return { actor: b.actor, businessId: b.businessId, ctx: await requestContext() };
}

/** Aviso (no bloqueante) de citas próximas afectadas, con enlace a la agenda del primer día afectado. */
function affectedNotice(slug: string, r: AffectedAppointments, professionalId?: string): ActionNotice {
  if (r.affectedAppointments === 0) return {};
  const params = new URLSearchParams({ vista: "dia" });
  if (r.firstAffectedDate) params.set("fecha", r.firstAffectedDate);
  if (professionalId) params.set("barbero", professionalId);
  return {
    notice: t.barbershop.affectedNotice.replace("{n}", String(r.affectedAppointments)),
    noticeHref: `/panel/${slug}/agenda?${params.toString()}`,
  };
}

// ── Enlace para agendar ──

export async function setBookingLinkAction(slug: string, mode: "enable" | "rotate" | "disable") {
  return runAction("set_booking_link", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await setBookingLink(actor, businessId, { mode }, ctx);
  });
}

// ── Barberos ──

export async function createProfessionalAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("create_professional", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await createProfessional(actor, businessId, formToObject(form), ctx);
  });
}

export async function updateProfessionalAction(slug: string, professionalId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_professional", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateProfessional(actor, businessId, professionalId, formToObject(form), ctx);
  });
}

export async function setProfessionalActiveAction(slug: string, professionalId: string, active: boolean) {
  return runAction("set_professional_active", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return affectedNotice(slug, await setProfessionalActive(actor, businessId, professionalId, { active }, ctx), professionalId);
  });
}

// ── Servicios ──

export async function createCatalogServiceAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("create_catalog_service", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await createCatalogService(actor, businessId, formToObject(form), ctx);
  });
}

export async function updateCatalogServiceAction(slug: string, serviceId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_catalog_service", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateCatalogService(actor, businessId, serviceId, formToObject(form), ctx);
  });
}

export async function setCatalogServiceActiveAction(slug: string, serviceId: string, active: boolean) {
  return runAction("set_catalog_service_active", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return affectedNotice(slug, await setCatalogServiceActive(actor, businessId, serviceId, { active }, ctx));
  });
}

// ── Horarios y días libres ──

export async function replaceWeeklyScheduleAction(slug: string, professionalId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("replace_weekly_schedule", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return affectedNotice(slug, await replaceWeeklySchedule(actor, businessId, professionalId, formToObject(form), ctx), professionalId);
  });
}

export async function addTimeOffAction(slug: string, professionalId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("add_time_off", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    return affectedNotice(slug, await addTimeOff(actor, businessId, professionalId, formToObject(form), ctx), professionalId);
  });
}

export async function removeTimeOffAction(slug: string, timeOffId: string) {
  return runAction("remove_time_off", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await removeTimeOff(actor, businessId, timeOffId, ctx);
  });
}

// ── Sello por cita (INC-05) ──

export async function updateAppointmentStampSettingsAction(slug: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("update_appointment_stamp_settings", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await updateAppointmentStampSettings(actor, businessId, formToObject(form), ctx);
  });
}
