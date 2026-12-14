"use server";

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
import { addTimeOff, removeTimeOff, replaceWeeklySchedule } from "@/server/modules/barbershop/scheduling-service";
import { runAction } from "@/server/web/action";
import { requestContext, requireBusiness } from "@/server/web/session";

/** El businessId sale del slug + membresía, nunca del formulario. */
async function scope(slug: string) {
  const b = await requireBusiness(slug);
  return { actor: b.actor, businessId: b.businessId, ctx: await requestContext() };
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
    await setProfessionalActive(actor, businessId, professionalId, { active }, ctx);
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
    await setCatalogServiceActive(actor, businessId, serviceId, { active }, ctx);
  });
}

// ── Horarios y días libres ──

export async function replaceWeeklyScheduleAction(slug: string, professionalId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("replace_weekly_schedule", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await replaceWeeklySchedule(actor, businessId, professionalId, formToObject(form), ctx);
  });
}

export async function addTimeOffAction(slug: string, professionalId: string, _: ActionResult<unknown> | null, form: FormData) {
  return runAction("add_time_off", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await addTimeOff(actor, businessId, professionalId, formToObject(form), ctx);
  });
}

export async function removeTimeOffAction(slug: string, timeOffId: string) {
  return runAction("remove_time_off", async () => {
    const { actor, businessId, ctx } = await scope(slug);
    await removeTimeOff(actor, businessId, timeOffId, ctx);
  });
}
