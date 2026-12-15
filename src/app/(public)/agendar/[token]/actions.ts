"use server";

import type { ActionResult } from "@/server/lib/errors";
import { formToObject } from "@/server/lib/validation";
import { createPublicBooking, findPublicSlots } from "@/server/modules/barbershop/public-booking";
import { runAction } from "@/server/web/action";
import { getCustomerActor, requestContext } from "@/server/web/session";

/** El negocio sale siempre del código del enlace (en el servidor), nunca de un campo del formulario. */
export async function findPublicSlotsAction(token: string, input: { serviceId: string; date: string; professionalId?: string }) {
  return runAction("public_find_slots", async () => {
    const r = await findPublicSlots(token, input, await requestContext());
    return { ...r, options: r.options.map((o) => ({ ...o, slots: o.slots.map((s) => s.toISOString()) })) };
  });
}

export type BookedAppointment = { startsAt: string; serviceName: string; professionalName: string };

export async function createPublicBookingAction(token: string, _: ActionResult<BookedAppointment> | null, form: FormData): Promise<ActionResult<BookedAppointment>> {
  return runAction("public_create_booking", async () => {
    const a = await createPublicBooking(token, formToObject(form), await requestContext(), await getCustomerActor());
    return { ...a, startsAt: a.startsAt.toISOString() };
  });
}
