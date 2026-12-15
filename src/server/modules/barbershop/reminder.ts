/**
 * Recordatorio de cita por wa.me (INC-13, CIT-18). Reglas puras, sin E/S: las usa `reminder-service.ts`.
 *
 * Es un mensaje de SERVICIO sobre una cita existente, no de marketing:
 * - Texto fijo en "tú" (negocio, primer nombre, servicio, barbero, fecha y hora locales del negocio y, si existen,
 *   dirección y teléfono del negocio). Sin texto libre ni contenido promocional: no sirve para promociones encubiertas.
 * - No exige el consentimiento de marketing ni cuenta para el límite de frecuencia de campañas.
 * - Solo citas PENDING o CONFIRMED que todavía no empezaron (sin ventana adicional: desde ya hasta el inicio).
 * - Teléfono: el E.164 del perfil del cliente; si la cita no tiene perfil, el teléfono de invitado normalizado
 *   (dato operativo de la reserva, N-8: nunca entra en segmentos ni campañas). La lista "no contactar" bloquea.
 */
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { es } from "@/i18n/es";
import { cleanValue } from "@/server/modules/messaging/composer-domain";
import { formatPhone, normalizePhone, type PhoneKind } from "@/server/modules/messaging/phone";
import { firstName } from "@/server/modules/messaging/segments-domain";
import { isActiveAppointment } from "./appointments";
import { formatTimeOfDay, utcToZoned, weekdayOf } from "./scheduling";

export type ReminderProblem = "NOT_ACTIVE" | "PAST" | "ANONYMIZED" | "NO_PHONE" | "INVALID_PHONE" | "NO_CONTACT";

/** ¿Se puede recordar la cita ahora? Solo activas (PENDING/CONFIRMED) y antes del inicio. */
export function reminderTimingProblem(a: { status: AppointmentStatus; startsAt: Date }, now: Date): "NOT_ACTIVE" | "PAST" | null {
  if (!isActiveAppointment(a.status)) return "NOT_ACTIVE";
  if (a.startsAt.getTime() <= now.getTime()) return "PAST";
  return null;
}

export type ReminderPhoneSource = "PROFILE" | "GUEST";
export type ReminderPhone =
  | { ok: true; e164: string; kind: PhoneKind; whatsappLikely: boolean; source: ReminderPhoneSource }
  | { ok: false; problem: "ANONYMIZED" | "NO_PHONE" | "INVALID_PHONE" };

/**
 * Teléfono del recordatorio. Con perfil: su `phoneE164` (un perfil anonimizado no se contacta). Sin perfil: el
 * teléfono de invitado de la cita, normalizado con el país del negocio. Un fijo es válido: solo se avisa
 * (`phone.ts`: no se bloquea por tipo hasta verificar los rangos con SUTEL).
 */
export function reminderPhone(input: {
  profile: { phoneE164: string | null; anonymizedAt: Date | null } | null;
  guestPhone: string | null;
  country: string;
}): ReminderPhone {
  const { profile } = input;
  if (profile?.anonymizedAt) return { ok: false, problem: "ANONYMIZED" };
  const raw = profile ? profile.phoneE164 : input.guestPhone;
  const source: ReminderPhoneSource = profile ? "PROFILE" : "GUEST";
  const n = normalizePhone(raw, input.country);
  if (!n.ok) return { ok: false, problem: n.reason === "EMPTY" ? "NO_PHONE" : "INVALID_PHONE" };
  return { ok: true, e164: n.e164, kind: n.kind, whatsappLikely: n.whatsappLikely, source };
}

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "martes 22 de diciembre" y "10:30" en la zona del negocio. */
export function reminderWhen(startsAt: Date, timeZone: string): { date: string; time: string } {
  const z = utcToZoned(startsAt, timeZone);
  const [, m, d] = z.date.split("-").map(Number);
  return { date: `${WEEKDAYS[weekdayOf(z.date)]} ${d} de ${MONTHS[m! - 1]}`, time: formatTimeOfDay(z.minute) };
}

/** Datos del mensaje. Todos salen de la base: no hay texto libre del personal. */
export interface ReminderContext {
  customerName: string;
  businessName: string;
  serviceName: string;
  professionalName: string;
  startsAt: Date;
  timezone: string;
  country: string;
  businessAddress?: string | null;
  businessPhone?: string | null;
}

const ADDRESS_MAX = 200;

/** Teléfono del negocio legible: E.164 formateado si se puede normalizar; si no, el texto limpio. */
function businessPhoneLabel(raw: string | null | undefined, country: string): string | null {
  const v = cleanValue(raw ?? "");
  if (!v) return null;
  const n = normalizePhone(v, country);
  return n.ok ? formatPhone(n.e164) : v.slice(0, 40);
}

/** Reemplazo en UNA pasada y sin patrones especiales de `replace` ("$&" en un nombre queda literal). */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z_]+)\}/g, (m, k: string) => values[k] ?? m);
}

/** Mensaje fijo del recordatorio (sin pie de baja: no es marketing). */
export function renderReminder(ctx: ReminderContext): string {
  const tpl = es.agenda.reminder.template;
  const name = firstName(ctx.customerName);
  const { date, time } = reminderWhen(ctx.startsAt, ctx.timezone);
  const v = {
    nombre: name,
    negocio: cleanValue(ctx.businessName),
    servicio: cleanValue(ctx.serviceName),
    barbero: cleanValue(ctx.professionalName),
    fecha: date,
    hora: time,
    direccion: cleanValue(ctx.businessAddress ?? "").slice(0, ADDRESS_MAX),
    telefono: businessPhoneLabel(ctx.businessPhone, ctx.country) ?? "",
  };
  const lines = [fill(name ? tpl.greeting : tpl.greetingNoName, v), fill(tpl.what, v), fill(tpl.when, v)];
  if (v.direccion) lines.push(fill(tpl.address, v));
  if (v.telefono) lines.push(fill(tpl.phone, v));
  return `${lines.join("\n")}\n\n${tpl.closing}`;
}

export function reminderProblemMessage(p: ReminderProblem): string {
  return es.agenda.reminder.problems[p];
}
