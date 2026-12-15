/**
 * Reglas puras de segmentos y contactables (INC-09: PRO-04, PRO-05, PRO-RN-05, PRO-RN-25, PRO-RN-26). Sin E/S.
 * El SQL de cada segmento vive en `segments.ts`; aquí se decide quién del segmento es contactable y por qué no.
 */
import { isE164 } from "./phone";

export const SEGMENT_KINDS = ["ALL", "FREQUENT", "NEW", "INACTIVE", "MIN_VISITS", "NEAR_REWARD", "REWARD_AVAILABLE"] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

/** Parámetros por defecto (PO §2.3, tabla de segmentos). */
export const SEGMENT_DEFAULTS = {
  FREQUENT: { minDays: 3, days: 90 },
  NEW: { days: 30 },
  INACTIVE: { days: 45 },
  MIN_VISITS: { minDays: 5, days: 180 },
  NEAR_REWARD: { maxMissing: 2 },
} as const;

export type SegmentInput =
  | { segment: "ALL" }
  | { segment: "FREQUENT"; minDays: number; days: number }
  | { segment: "NEW"; days: number }
  | { segment: "INACTIVE"; days: number }
  | { segment: "MIN_VISITS"; minDays: number; days: number }
  | { segment: "NEAR_REWARD"; maxMissing: number }
  | { segment: "REWARD_AVAILABLE" };

/**
 * Motivos de exclusión en orden de PRECEDENCIA: un perfil cuenta solo en el primero que cumple, así que
 * segmento = contactables + suma de excluidos (CA-PRO-03).
 *  1. NO_CONSENT: sin consentimiento WhatsApp vigente (la base legal va primero).
 *  2. INVALID_PHONE: sin teléfono E.164 válido o distinto del número consentido (PRO-RN-24).
 *  3. EXCLUDED: el número está en la lista "no contactar" (PRO-RN-23).
 *  4. FREQUENCY_LIMIT: el número ya recibió demasiados mensajes (PRO-RN-25).
 *  5. DUPLICATE_PHONE: otro perfil contactable comparte el número y es más reciente (PRO-RN-26).
 */
export const EXCLUSION_REASONS = ["NO_CONSENT", "INVALID_PHONE", "EXCLUDED", "FREQUENCY_LIMIT", "DUPLICATE_PHONE"] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

// ───────────────────────── Límite de frecuencia (PRO-RN-25) ─────────────────────────

export interface FrequencyLimits {
  /** Máximo de mensajes de marketing en la ventana. */
  maxMessages: number;
  windowDays: number;
  /** Días mínimos entre un mensaje y el siguiente. */
  minGapDays: number;
}

/** PO: como máximo 2 mensajes cada 30 días y al menos 7 días entre uno y otro. */
export const FREQUENCY_LIMITS: FrequencyLimits = { maxMessages: 2, windowDays: 30, minGapDays: 7 };

const DAY_MS = 86_400_000;

/**
 * ¿Se le puede enviar otro mensaje a este número ahora? Ventanas móviles en instantes (no días de calendario):
 * cuenta los envíos de los últimos `windowDays × 24 h` (un envío de hace exactamente 30 días ya no cuenta) y exige
 * que el último tenga al menos `minGapDays × 24 h` (justo 7 días después ya se puede). Los envíos futuros se ignoran.
 */
export function withinFrequencyLimit(sends: readonly Date[], now: Date, limits: FrequencyLimits = FREQUENCY_LIMITS): boolean {
  const t = now.getTime();
  const past = sends.map((d) => d.getTime()).filter((s) => s <= t);
  const inWindow = past.filter((s) => s > t - limits.windowDays * DAY_MS).length;
  if (inWindow >= limits.maxMessages) return false;
  const last = past.length ? Math.max(...past) : null;
  return last === null || t - last >= limits.minGapDays * DAY_MS;
}

// ───────────────────────── Contactables (PRO-RN-05) ─────────────────────────

export interface SegmentMember {
  profileId: string;
  phoneE164: string | null;
  createdAt: Date;
  /** Estado vigente del canal WHATSAPP (último registro del libro de consentimiento). */
  consentStatus: "GRANTED" | "WITHDRAWN" | "NONE";
  /** Número consentido (solo si GRANTED). */
  consentPhoneE164: string | null;
}

export interface ReachContext {
  /** Números con exclusión vigente. */
  excludedPhones: ReadonlySet<string>;
  /** Envíos de marketing previos (MARKED_SENT) por número, unidos con los de los perfiles que lo usan (`segments.ts`). */
  sendsByPhone: ReadonlyMap<string, readonly Date[]>;
  now: Date;
  limits?: FrequencyLimits;
}

export interface SegmentReach {
  segment: number;
  contactables: number;
  excluded: Record<ExclusionReason, number>;
  /** Detalle de NO_CONSENT (no suma aparte): cuántos se dieron de baja (WITHDRAWN) frente a los que nunca aceptaron. */
  noConsentWithdrawn: number;
  /** Perfiles contactables, del más reciente al más antiguo (uno por número). */
  contactableProfileIds: string[];
}

/** Primer motivo que excluye al perfil por sí solo (sin mirar duplicados), o null si pasa. */
export function exclusionReasonOf(m: SegmentMember, ctx: ReachContext): Exclude<ExclusionReason, "DUPLICATE_PHONE"> | null {
  if (m.consentStatus !== "GRANTED") return "NO_CONSENT";
  if (!m.phoneE164 || !isE164(m.phoneE164) || m.consentPhoneE164 !== m.phoneE164) return "INVALID_PHONE";
  if (ctx.excludedPhones.has(m.phoneE164)) return "EXCLUDED";
  if (!withinFrequencyLimit(ctx.sendsByPhone.get(m.phoneE164) ?? [], ctx.now, ctx.limits)) return "FREQUENCY_LIMIT";
  return null;
}

/** Más reciente primero: `createdAt` descendente y, a igual fecha, id descendente (UUIDv7 ordenable). */
function newerFirst(a: SegmentMember, b: SegmentMember): number {
  const t = b.createdAt.getTime() - a.createdAt.getTime();
  if (t !== 0) return t;
  return a.profileId < b.profileId ? 1 : a.profileId > b.profileId ? -1 : 0;
}

/**
 * Clasifica cada perfil del segmento en contactable o en UN motivo de exclusión (precedencia de
 * EXCLUSION_REASONS). La deduplicación por número (PRO-RN-26) se aplica solo entre perfiles que pasaron todo lo
 * demás: gana el perfil más reciente y los otros cuentan como DUPLICATE_PHONE.
 */
export function computeReach(members: readonly SegmentMember[], ctx: ReachContext): SegmentReach {
  const excluded = Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, 0])) as Record<ExclusionReason, number>;
  const passing: SegmentMember[] = [];
  let noConsentWithdrawn = 0;
  for (const m of members) {
    const reason = exclusionReasonOf(m, ctx);
    if (reason === "NO_CONSENT" && m.consentStatus === "WITHDRAWN") noConsentWithdrawn++;
    if (reason) excluded[reason]++;
    else passing.push(m);
  }
  const seen = new Set<string>();
  const contactableProfileIds: string[] = [];
  for (const m of [...passing].sort(newerFirst)) {
    if (seen.has(m.phoneE164!)) {
      excluded.DUPLICATE_PHONE++;
      continue;
    }
    seen.add(m.phoneE164!);
    contactableProfileIds.push(m.profileId);
  }
  return { segment: members.length, contactables: contactableProfileIds.length, excluded, noConsentWithdrawn, contactableProfileIds };
}

/** Largo máximo de {nombre_cliente} (PRO-RN-13), en unidades UTF-16 (las mismas que cuenta el límite de 600). */
export const FIRST_NAME_MAX = 40;

/**
 * Primer nombre para la vista previa y {nombre_cliente} (INC-10): sin apellidos ni otros datos, sin caracteres de
 * control ni de formato, y con máx. 40 caracteres (PRO-RN-13). El corte no parte un emoji por la mitad: un
 * sustituto suelto rompería `encodeURIComponent` al armar el enlace de wa.me.
 */
export function firstName(displayName: string): string {
  // Los saltos de línea y tabuladores separan palabras; el resto de los caracteres de control se quita.
  const clean = displayName.replace(/[\t\n\v\f\r]/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  const first = (clean.split(/\s+/)[0] ?? "").slice(0, FIRST_NAME_MAX);
  return /[\uD800-\uDBFF]$/.test(first) ? first.slice(0, -1) : first;
}
