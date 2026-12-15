/**
 * Normalización de teléfonos a E.164 (INC-07). Puro y sin dependencias.
 *
 * Costa Rica (plan de numeración de SUTEL): 8 dígitos nacionales, prefijo +506.
 *  - 5, 6, 7, 8 → móvil (WhatsApp probable).
 *  - 2, 4       → fijo (número válido, pero "WhatsApp poco probable").
 *  - Otros (0, 1, 3, 9, números 800/900 de 10+ dígitos) → inválido.
 * Rangos exactos: verificar con SUTEL antes de BLOQUEAR algo por tipo; hoy solo se marca.
 *
 * Otros países: solo se acepta el número que ya viene en E.164 ("+" o "00" + código de país).
 *
 * La migración 20261220000000_whatsapp_consent repite esta regla en SQL para el backfill; una prueba de
 * integración compara las dos. Si se cambia aquí, cambiarla también allí (en una migración nueva).
 */

export type PhoneKind = "MOBILE" | "LANDLINE" | "UNKNOWN";

export type PhoneResult =
  | { ok: true; e164: string; kind: PhoneKind; whatsappLikely: boolean }
  | { ok: false; reason: "EMPTY" | "INVALID" };

const E164 = /^\+[1-9][0-9]{7,14}$/;
const CR_NATIONAL = /^[245678][0-9]{7}$/;

export function isE164(value: string): boolean {
  return E164.test(value);
}

/** Número E.164 legible para el cliente: "+506 8888 1234" en Costa Rica; otros países tal cual. */
export function formatPhone(e164: string): string {
  const m = /^\+506(\d{4})(\d{4})$/.exec(e164);
  return m ? `+506 ${m[1]} ${m[2]}` : e164;
}

function crResult(national: string): PhoneResult {
  if (!CR_NATIONAL.test(national)) return { ok: false, reason: "INVALID" };
  const landline = national[0] === "2" || national[0] === "4";
  return { ok: true, e164: `+506${national}`, kind: landline ? "LANDLINE" : "MOBILE", whatsappLikely: !landline };
}

export function normalizePhone(raw: string | null | undefined, defaultCountry: string = "CR"): PhoneResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: false, reason: "EMPTY" };
  // Separadores tolerados: espacios (incluidos los no separables), guiones, puntos y paréntesis.
  let s = trimmed.replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  const country = defaultCountry.toUpperCase();

  if (s.startsWith("+")) {
    if (s.startsWith("+506")) return crResult(s.slice(4));
    if (!E164.test(s)) return { ok: false, reason: "INVALID" };
    return { ok: true, e164: s, kind: "UNKNOWN", whatsappLikely: true };
  }
  if (!/^[0-9]+$/.test(s)) return { ok: false, reason: "INVALID" };
  if (country === "CR") {
    if (s.length === 8) return crResult(s);
    if (s.length === 11 && s.startsWith("506")) return crResult(s.slice(3));
  }
  return { ok: false, reason: "INVALID" };
}
