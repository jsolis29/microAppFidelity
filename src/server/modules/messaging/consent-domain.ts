/**
 * Reglas puras del consentimiento de marketing (INC-07). Sin E/S: las usa el servicio y, más adelante,
 * los segmentos y campañas (INC-09/INC-11).
 */

export type ConsentChannel = "GENERAL" | "WHATSAPP";
export type ConsentAction = "GRANTED" | "WITHDRAWN";

export interface ConsentRecordLike {
  channel: ConsentChannel;
  action: ConsentAction;
  phoneE164: string | null;
  createdAt: Date;
  /** Orden de inserción (desempata la misma created_at de una transacción). */
  seq?: bigint | number | null;
}

export interface CurrentConsent {
  status: "GRANTED" | "WITHDRAWN" | "NONE";
  /** Número consentido (solo WHATSAPP GRANTED). */
  phoneE164: string | null;
  since: Date | null;
}

function after(a: ConsentRecordLike, b: ConsentRecordLike): boolean {
  const t = a.createdAt.getTime() - b.createdAt.getTime();
  if (t !== 0) return t > 0;
  return BigInt(a.seq ?? 0) > BigInt(b.seq ?? 0);
}

/** Estado vigente de un canal: gana el último registro (fecha y, a igual fecha, orden de inserción). Sin registros = NONE. */
export function currentConsent(records: readonly ConsentRecordLike[], channel: ConsentChannel): CurrentConsent {
  let last: ConsentRecordLike | null = null;
  for (const r of records) {
    if (r.channel !== channel) continue;
    if (!last || after(r, last)) last = r;
  }
  if (!last) return { status: "NONE", phoneE164: null, since: null };
  return {
    status: last.action,
    phoneE164: last.action === "GRANTED" ? last.phoneE164 : null,
    since: last.createdAt,
  };
}

export type NotContactableReason = "ANONYMIZED" | "NO_CONSENT" | "NO_PHONE" | "PHONE_CHANGED";

/**
 * ¿Se le puede escribir por WhatsApp a este cliente? (PRO-RN-05, parte del perfil: la exclusión "no contactar"
 * y los límites de frecuencia llegan en INC-09/INC-11.)
 * Requiere: perfil sin anonimizar, consentimiento WHATSAPP vigente, teléfono E.164 y que sea el MISMO número
 * que se consintió (PRO-RN-24: el consentimiento no se traslada a un número nuevo).
 * El teléfono de un invitado de una cita (guest_phone) nunca pasa por aquí: no es un perfil.
 */
export function whatsAppContactability(
  profile: { phoneE164: string | null; anonymizedAt: Date | null },
  consents: readonly ConsentRecordLike[],
): { ok: true; phoneE164: string } | { ok: false; reason: NotContactableReason } {
  if (profile.anonymizedAt) return { ok: false, reason: "ANONYMIZED" };
  const c = currentConsent(consents, "WHATSAPP");
  if (c.status !== "GRANTED") return { ok: false, reason: "NO_CONSENT" };
  if (!profile.phoneE164) return { ok: false, reason: "NO_PHONE" };
  if (c.phoneE164 !== profile.phoneE164) return { ok: false, reason: "PHONE_CHANGED" };
  return { ok: true, phoneE164: profile.phoneE164 };
}

export function isWhatsAppContactable(
  profile: { phoneE164: string | null; anonymizedAt: Date | null },
  consents: readonly ConsentRecordLike[],
): boolean {
  return whatsAppContactability(profile, consents).ok;
}
