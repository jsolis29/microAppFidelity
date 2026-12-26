/**
 * Agendar desde el enlace del negocio (lado del cliente, sin cuenta).
 *
 * Aislamiento: el negocio sale SOLO del código del enlace. Nada de lo que envía el navegador elige el negocio, y
 * todo lo demás corre en `withTenant` de ese negocio: un barbero, servicio o cita de otro responde NOT_FOUND.
 * Un código inválido, desactivado o de un negocio que no puede operar responde igual (NOT_FOUND).
 */
import type { CustomerActor } from "@/server/auth/rbac";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import { ipKey } from "@/server/lib/client-ip";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput } from "@/server/lib/validation";
import { hasSubscriptionAccess } from "@/server/modules/businesses/subscription";
import { normalizePhone } from "@/server/modules/messaging/phone";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { t } from "@/i18n";
import { assertSlotBookable, bookingSetupTx, findSlotsTx, loadBookable, professionalName, recordEvent, rethrowSlotTaken } from "./agenda-service";
import { ACTIVE_APPOINTMENT_STATUSES } from "./appointments";
import { BOOKING_TOKEN_RE } from "./booking-link";
import { isAppointmentsEnabled } from "./domain";
import { publicBookingSchema, publicSlotsSchema } from "./schemas";
import { lockProfessional } from "./tx-helpers";

/** Citas próximas que un mismo teléfono puede tener en el negocio reservando en línea. */
export const MAX_ONLINE_APPOINTMENTS_PER_PHONE = 3;

/** Citas que un negocio recibe por el enlace en una hora: frena a quien intente llenarle la agenda desde muchas conexiones. */
export const MAX_ONLINE_APPOINTMENTS_PER_HOUR = 40;

const LINK_NOT_FOUND = () => errors.notFound("El enlace para agendar");

async function businessOfLink(token: string, now: Date) {
  if (!BOOKING_TOKEN_RE.test(token)) return null;
  const s = await withPlatform((tx) =>
    tx.businessSettings.findUnique({
      where: { bookingToken: token },
      select: {
        appointmentsEnabled: true,
        business: {
          select: {
            id: true, name: true, category: true, status: true, country: true, address: true, phone: true,
            logoKey: true, primaryColor: true, secondaryColor: true, trialEndsAt: true, paidUntil: true,
          },
        },
      },
    }),
  );
  if (!s || s.business.status !== "ACTIVE") return null;
  // Con la suscripción vencida el personal no ve la agenda: no se reciben citas que nadie atendería.
  if (!hasSubscriptionAccess(s.business, now)) return null;
  if (!isAppointmentsEnabled({ category: s.business.category, appointmentsEnabled: s.appointmentsEnabled })) return null;
  return s.business;
}

/** Datos de la página del enlace, o null si no sirve. Solo catálogo activo y marca de ese negocio. */
export async function getPublicBooking(token: string, now: Date = new Date()) {
  const b = await businessOfLink(token, now);
  if (!b) return null;
  const setup = await withTenant(b.id, (tx) => bookingSetupTx(tx, b.id, now));
  return {
    business: { name: b.name, category: b.category, address: b.address, phone: b.phone, logoKey: b.logoKey, primaryColor: b.primaryColor, secondaryColor: b.secondaryColor },
    ...setup,
  };
}

/** Horarios libres. Nunca dice por qué falta un horario (ocupado, día libre…). */
export async function findPublicSlots(token: string, input: unknown, ctx: RequestContext, now: Date = new Date()) {
  const q = parseInput(publicSlotsSchema, input);
  await enforceRateLimit(`book-slots:ip:${ipKey(ctx.ip)}`, 120, 600);
  const b = await businessOfLink(token, now);
  if (!b) throw LINK_NOT_FOUND();
  const r = await withTenant(b.id, (tx) => findSlotsTx(tx, b.id, q, now));
  return { ...r, options: r.options.map((o) => ({ ...o, unavailableReason: null })) };
}

/**
 * Crea la cita en estado PENDIENTE (el negocio la confirma). Usa la misma validación de horario que el personal.
 * Si quien agenda tiene sesión, perfil EN ESTE negocio y escribe su mismo teléfono, la cita queda en su perfil;
 * si no, queda como cliente sin registro. Nunca se informa si el teléfono ya existe.
 */
export async function createPublicBooking(token: string, input: unknown, ctx: RequestContext, customer: CustomerActor | null = null, now: Date = new Date()) {
  const data = parseInput(publicBookingSchema, input);
  await enforceRateLimit(`book:ip:${ipKey(ctx.ip)}`, 10, 3600);
  const b = await businessOfLink(token, now);
  if (!b) throw LINK_NOT_FOUND();
  const phone = normalizePhone(data.phone, b.country);
  if (!phone.ok) throw new AppError("VALIDATION", t.consent.phoneInvalid, { phone: [t.consent.phoneInvalid] });
  const { e164 } = phone;
  await enforceRateLimit(`book:phone:${b.id}:${e164}`, 6, 86_400);
  const { security } = await getPlatformSettings();

  return withTenant(b.id, async (tx) => {
    const { professional, service } = await loadBookable(tx, b.id, data.professionalId, data.serviceId);
    const profile = customer
      ? await tx.customerBusinessProfile.findFirst({ where: { businessId: b.id, customerId: customer.customerId, phoneE164: e164, anonymizedAt: null }, select: { id: true } })
      : null;
    await lockProfessional(tx, b.id, professional.id);
    const upcoming = await tx.appointment.count({
      where: {
        businessId: b.id,
        status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
        startsAt: { gte: now },
        // Las citas fijas que agendó el negocio no gastan el cupo en línea del cliente.
        seriesId: null,
        OR: [{ guestPhone: e164 }, { profile: { phoneE164: e164 } }],
      },
    });
    if (upcoming >= MAX_ONLINE_APPOINTMENTS_PER_PHONE) throw errors.precondition(t.publicBooking.tooMany);
    const lastHour = await tx.appointment.count({ where: { businessId: b.id, bookedOnline: true, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
    if (lastHour >= MAX_ONLINE_APPOINTMENTS_PER_HOUR) throw errors.precondition(t.publicBooking.busy);
    await assertSlotBookable(tx, { businessId: b.id, professional, service, startsAt: data.startsAt, now });
    const appointment = await tx.appointment.create({
      data: {
        businessId: b.id,
        professionalId: professional.id,
        serviceId: service.id,
        ...(profile ? { profileId: profile.id } : { guestName: data.name, guestPhone: e164 }),
        startsAt: data.startsAt,
        endsAt: new Date(data.startsAt.getTime() + service.durationMinutes * 60_000),
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        priceCents: service.priceCents,
        bookedOnline: true,
      },
    });
    const name = await professionalName(tx, b.id, professional.id);
    await recordEvent(tx, { userId: null, name: t.publicBooking.eventActor }, {
      businessId: b.id,
      appointmentId: appointment.id,
      type: "CREATED",
      to: "PENDING",
      data: { startsAt: appointment.startsAt.toISOString(), professionalName: name, serviceName: service.name, online: true, termsVersion: security.termsVersion },
    });
    await audit(tx, profile && customer ? customer : { kind: "system" }, {
      businessId: b.id,
      action: "appointment.created",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { professionalId: professional.id, serviceId: service.id, startsAt: appointment.startsAt.toISOString(), guest: !profile, online: true },
      ip: ctx.ip,
    });
    return { startsAt: appointment.startsAt, serviceName: service.name, professionalName: name ?? "" };
  }).catch(rethrowSlotTaken);
}
