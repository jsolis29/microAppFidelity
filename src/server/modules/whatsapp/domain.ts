/**
 * WhatsApp por negocio: reglas puras (sin E/S) de los mensajes automáticos de citas.
 *
 * Son mensajes de SERVICIO (categoría UTILITY de Meta) con texto fijo: sin contenido promocional ni texto libre.
 * Datos de la API verificados en la documentación oficial de Meta el 2026-12-25.
 */
import { createHmac } from "node:crypto";
import { es } from "@/i18n/es";
import { safeEqual } from "@/server/auth/crypto";
import { reminderWhen } from "@/server/modules/barbershop/reminder";
import { cleanValue } from "@/server/modules/messaging/composer-domain";
import { firstName } from "@/server/modules/messaging/segments-domain";

export const REMINDER_HOURS = [2, 4, 12, 24, 48] as const;
export const MAX_SEND_ATTEMPTS = 5;

export type AppointmentMessageKind = "CONFIRMATION" | "REMINDER";

/** Cambiar el texto de una plantilla exige otro nombre (…_v2): Meta aprueba cada texto por separado. */
export const TEMPLATES: Record<AppointmentMessageKind, { name: string; language: string; body: string }> = {
  CONFIRMATION: { name: "miclubcr_cita_confirmada_v1", language: "es", body: es.whatsapp.templates.CONFIRMATION },
  REMINDER: { name: "miclubcr_cita_recordatorio_v1", language: "es", body: es.whatsapp.templates.REMINDER },
};

export interface TemplateData {
  customerName: string;
  businessName: string;
  serviceName: string;
  professionalName: string;
  startsAt: Date;
  timezone: string;
}

/** Valores de {{1}}…{{6}}. Meta rechaza parámetros vacíos o con saltos de línea. */
export function templateParams(d: TemplateData): string[] {
  const { date, time } = reminderWhen(d.startsAt, d.timezone);
  const clean = (v: string, fallback: string) => cleanValue(v).slice(0, 120) || fallback;
  const w = es.whatsapp.fallback;
  return [clean(firstName(d.customerName), w.customer), clean(d.businessName, w.business), clean(d.serviceName, w.service), clean(d.professionalName, w.professional), date, time];
}

export const SAMPLE_PARAMS = es.whatsapp.sampleParams;

export function renderTemplate(kind: AppointmentMessageKind, params: readonly string[]): string {
  return TEMPLATES[kind].body.replace(/\{\{(\d)\}\}/g, (m, i: string) => params[Number(i) - 1] ?? m);
}

export type FailureReason = "AUTH" | "RATE_LIMIT" | "UNAVAILABLE" | "NOT_ON_WHATSAPP" | "NOT_ALLOWED_RECIPIENT" | "TEMPLATE" | "ACCOUNT" | "BILLING" | "UNKNOWN_RESULT" | "OTHER";
/** Motivos por los que un mensaje se omite sin intentarlo. */
export type SkipReason =
  | "OFF" | "APPOINTMENT_CHANGED" | "PAST" | "ANONYMIZED" | "NO_PHONE" | "INVALID_PHONE" | "NO_CONTACT" | "BUSINESS_INACTIVE" | "NOT_CONFIGURED" | "TEMPLATE_NOT_APPROVED";

/** Error de Meta → motivo, si se reintenta y si el problema es de la cuenta (se avisa en el admin). */
export function classifyMetaError(code: number | null, httpStatus: number): { reason: FailureReason; retryable: boolean; account: boolean } {
  const r = (reason: FailureReason, retryable = false, account = false) => ({ reason, retryable, account });
  switch (code) {
    case 4:
    case 80007:
    case 130429:
    case 131056:
      return r("RATE_LIMIT", true);
    case 131000:
    case 131016:
      return r("UNAVAILABLE", true);
    case 131026:
      return r("NOT_ON_WHATSAPP");
    case 131030:
      return r("NOT_ALLOWED_RECIPIENT");
    case 132000:
    case 132001:
    case 132015:
    case 132016:
      return r("TEMPLATE", false, true);
    case 131042:
      return r("BILLING", false, true);
    case 368:
    case 131031:
    case 131048:
    case 133010:
      return r("ACCOUNT", false, true);
    case 0:
    case 10:
    case 190:
      return r("AUTH", false, true);
  }
  if (code !== null && code >= 200 && code <= 299) return r("AUTH", false, true);
  if (httpStatus === 401 || httpStatus === 403) return r("AUTH", false, true);
  if (httpStatus === 429) return r("RATE_LIMIT", true);
  if (httpStatus >= 500) return r("UNAVAILABLE", true);
  return r("OTHER");
}

/** 1, 2, 4, 8… minutos. */
export function retryDelayMs(attempts: number): number {
  return 60_000 * 2 ** Math.max(0, attempts - 1);
}

/** X-Hub-Signature-256: HMAC-SHA256 del cuerpo crudo con el App Secret. */
export function validSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header) return false;
  return safeEqual(header, `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`);
}

export type DeliveryStatus = "SENT" | "DELIVERED" | "READ" | "FAILED";
/** Estados desde los que se acepta cada aviso: nunca retrocede y los repetidos no cambian nada. */
export const ACCEPTED_FROM: Record<DeliveryStatus, ("SENDING" | "SENT" | "DELIVERED")[]> = {
  SENT: ["SENDING"],
  DELIVERED: ["SENDING", "SENT"],
  READ: ["SENDING", "SENT", "DELIVERED"],
  FAILED: ["SENDING", "SENT"],
};

export interface WebhookEvents {
  statuses: { phoneNumberId: string | null; id: string; status: DeliveryStatus; at: Date; errorCode: number | null }[];
  templates: { wabaId: string; name: string; language: string; event: string }[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Lee solo lo que se usa; lo desconocido (mensajes entrantes, otros campos) se ignora. */
export function parseWebhook(body: unknown, now: Date): WebhookEvents {
  const out: WebhookEvents = { statuses: [], templates: [] };
  for (const entry of list(obj(body).entry)) {
    for (const change of list(entry.changes)) {
      const value = obj(change.value);
      if (change.field === "messages") {
        for (const s of list(value.statuses)) {
          const id = text(s.id);
          const status = { sent: "SENT", delivered: "DELIVERED", read: "READ", failed: "FAILED" }[text(s.status) ?? ""] as DeliveryStatus | undefined;
          if (!id || !status) continue;
          const seconds = Number(s.timestamp);
          const code = list(s.errors)[0]?.code;
          out.statuses.push({
            phoneNumberId: text(obj(value.metadata).phone_number_id),
            id,
            status,
            at: Number.isInteger(seconds) && seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000) : now,
            errorCode: typeof code === "number" && Number.isInteger(code) && Math.abs(code) < 2 ** 31 ? code : null,
          });
        }
      } else if (change.field === "message_template_status_update") {
        const name = text(value.message_template_name);
        const event = text(value.event);
        const wabaId = text(entry.id);
        if (name && event && wabaId) out.templates.push({ wabaId, name, language: text(value.message_template_language) ?? "", event: event.slice(0, 40) });
      }
    }
  }
  return out;
}
