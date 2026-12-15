/**
 * Segmentos con conteo de contactables (INC-09: PRO-04, PRO-05, PRO-RN-05 a 07, PRO-RN-25, PRO-RN-26).
 *
 * - Cada segmento es SQL dentro de `withTenant` (RLS), en la zona horaria del negocio, y SIEMPRE excluye
 *   perfiles anonimizados.
 * - Actividad = día local del negocio con al menos un `stamp_transaction` STAMP o una visita no anulada
 *   (`customer_visit_days`). Se cuentan DÍAS, no eventos.
 * - "Los últimos D días" = desde hoy − D hasta hoy (fechas locales, ambos incluidos). INACTIVE es el complemento:
 *   última actividad (o alta, si nunca tuvo) ANTERIOR a hoy − D.
 * - Solo se leen perfiles: el teléfono del invitado de una cita (`appointments.guest_phone`) nunca entra (N-8).
 * - Permisos: conteos con `promotion:read`; el perfil de ejemplo para la vista previa (INC-10) con `promotion:manage`.
 */
import { Prisma } from "@/generated/prisma/client";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { parseInput } from "@/server/lib/validation";
import { addDaysToDate, todayIn } from "@/server/modules/barbershop/scheduling";
import { activeExcludedPhonesTx } from "./exclusions";
import { segmentInputSchema } from "./schemas";
import { computeReach, firstName, FREQUENCY_LIMITS, type SegmentInput, type SegmentMember, type SegmentReach } from "./segments-domain";

const DAY_MS = 86_400_000;

// ───────────────────────── Historial de envíos (límite de frecuencia) ─────────────────────────

/**
 * Fuente de los envíos de marketing previos para el límite de frecuencia (PRO-RN-25). Clave: número E.164
 * (el límite es por persona, y una persona puede tener dos perfiles con el mismo número).
 */
export interface MarketingSendHistory {
  sendsByPhone(tx: Tx, businessId: string, phones: readonly string[], since: Date): Promise<Map<string, Date[]>>;
}

/**
 * Implementación actual: todavía no existen campañas ni envíos, así que nadie llega al límite.
 * TODO(INC-11): leer los `campaign_recipients` MARKED_SENT (manual) o `sent` (API) del negocio desde `since`,
 * agrupados por `phone_e164`. El cálculo de contactables ya aplica la regla (`withinFrequencyLimit`).
 */
export const campaignSendHistory: MarketingSendHistory = {
  async sendsByPhone() {
    return new Map();
  },
};

// ───────────────────────── SQL de segmentos ─────────────────────────

/** Días de actividad por perfil (fecha local): visitas no anuladas ∪ días con un sello STAMP. */
function activityDaysSql(businessId: string, timezone: string) {
  return Prisma.sql`
    SELECT d.profile_id, d.visit_date AS day
      FROM customer_visit_days d
     WHERE d.business_id = ${businessId}::uuid
    UNION
    SELECT c.profile_id, (st.created_at AT TIME ZONE ${timezone})::date AS day
      FROM stamp_transactions st
      JOIN loyalty_cards c ON c.id = st.card_id AND c.business_id = st.business_id
     WHERE st.business_id = ${businessId}::uuid AND st.type = 'STAMP'`;
}

/** Ids de perfil del segmento (antes de quitar anonimizados, que se filtran después para todos). */
function membersSql(input: SegmentInput, businessId: string, timezone: string, today: string, now: Date) {
  const act = activityDaysSql(businessId, timezone);
  switch (input.segment) {
    case "ALL":
      return Prisma.sql`SELECT p.id FROM customer_business_profiles p WHERE p.business_id = ${businessId}::uuid`;
    case "FREQUENT":
    case "MIN_VISITS": {
      const from = addDaysToDate(today, -input.days);
      return Prisma.sql`
        SELECT a.profile_id AS id FROM (${act}) a
         WHERE a.day BETWEEN ${from}::date AND ${today}::date
         GROUP BY a.profile_id
        HAVING count(DISTINCT a.day) >= ${input.minDays}`;
    }
    case "NEW": {
      const from = addDaysToDate(today, -input.days);
      return Prisma.sql`
        SELECT p.id FROM customer_business_profiles p
         WHERE p.business_id = ${businessId}::uuid AND (p.created_at AT TIME ZONE ${timezone})::date >= ${from}::date`;
    }
    case "INACTIVE": {
      const limit = addDaysToDate(today, -input.days);
      return Prisma.sql`
        SELECT p.id FROM customer_business_profiles p
          LEFT JOIN (SELECT a.profile_id, max(a.day) AS last_day FROM (${act}) a GROUP BY a.profile_id) l ON l.profile_id = p.id
         WHERE p.business_id = ${businessId}::uuid
           AND coalesce(l.last_day, (p.created_at AT TIME ZONE ${timezone})::date) < ${limit}::date`;
    }
    case "NEAR_REWARD":
      return Prisma.sql`
        SELECT DISTINCT c.profile_id AS id
          FROM loyalty_cards c
          JOIN loyalty_programs pr ON pr.id = c.program_id AND pr.business_id = c.business_id
         WHERE c.business_id = ${businessId}::uuid
           AND c.status = 'ACTIVE' AND (c.expires_at IS NULL OR c.expires_at > ${now}::timestamptz)
           AND pr.status = 'ACTIVE'
           AND pr.stamps_required - c.stamp_count BETWEEN 1 AND ${input.maxMissing}
           AND NOT EXISTS (
             SELECT 1 FROM rewards r
              WHERE r.card_id = c.id AND r.business_id = c.business_id
                AND r.status = 'AVAILABLE' AND (r.expires_at IS NULL OR r.expires_at > ${now}::timestamptz))`;
    case "REWARD_AVAILABLE":
      return Prisma.sql`
        SELECT DISTINCT c.profile_id AS id
          FROM rewards r
          JOIN loyalty_cards c ON c.id = r.card_id AND c.business_id = r.business_id
         WHERE r.business_id = ${businessId}::uuid
           AND r.status = 'AVAILABLE' AND (r.expires_at IS NULL OR r.expires_at > ${now}::timestamptz)`;
  }
}

interface MemberRow {
  id: string;
  phone_e164: string | null;
  created_at: Date;
  consent_action: "GRANTED" | "WITHDRAWN" | null;
  consent_phone: string | null;
}

/** Perfiles del segmento (sin anonimizar) con su consentimiento WhatsApp vigente (último registro del libro). */
export async function segmentMembersTx(tx: Tx, businessId: string, input: SegmentInput, now: Date): Promise<SegmentMember[]> {
  const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const today = todayIn(timezone, now);
  const rows = await tx.$queryRaw<MemberRow[]>`
    WITH members AS (${membersSql(input, businessId, timezone, today, now)})
    SELECT p.id, p.phone_e164, p.created_at, wa.action AS consent_action, wa.phone_e164 AS consent_phone
      FROM customer_business_profiles p
      JOIN (SELECT DISTINCT id FROM members) m ON m.id = p.id
      LEFT JOIN LATERAL (
        SELECT cr.action::text AS action, cr.phone_e164
          FROM consent_records cr
         WHERE cr.profile_id = p.id AND cr.business_id = p.business_id AND cr.channel = 'WHATSAPP'
         ORDER BY cr.created_at DESC, cr.seq DESC
         LIMIT 1) wa ON true
     WHERE p.business_id = ${businessId}::uuid AND p.anonymized_at IS NULL`;
  return rows.map((r) => ({
    profileId: r.id,
    phoneE164: r.phone_e164,
    createdAt: r.created_at,
    consentStatus: r.consent_action ?? "NONE",
    consentPhoneE164: r.consent_action === "GRANTED" ? r.consent_phone : null,
  }));
}

/** Segmento → contactables con el desglose de exclusiones (sin control de permisos: uso interno y pruebas). */
export async function segmentReachTx(
  tx: Tx,
  businessId: string,
  input: SegmentInput,
  now: Date = new Date(),
  history: MarketingSendHistory = campaignSendHistory,
): Promise<SegmentReach> {
  const members = await segmentMembersTx(tx, businessId, input, now);
  const phones = [...new Set(members.map((m) => m.phoneE164).filter((p): p is string => !!p))];
  const since = new Date(now.getTime() - FREQUENCY_LIMITS.windowDays * DAY_MS);
  const [excludedPhones, sendsByPhone] = await Promise.all([
    activeExcludedPhonesTx(tx, businessId),
    phones.length ? history.sendsByPhone(tx, businessId, phones, since) : Promise.resolve(new Map<string, Date[]>()),
  ]);
  return computeReach(members, { excludedPhones, sendsByPhone, now });
}

// ───────────────────────── Servicio ─────────────────────────

/** Conteo en vivo del segmento y de los contactables, con el desglose (PRO-04, PRO-05). Solo números. */
export async function previewSegment(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "promotion:read", businessId);
  const params = parseInput(segmentInputSchema, input) as SegmentInput;
  return withTenant(businessId, async (tx) => {
    const r = await segmentReachTx(tx, businessId, params, now);
    return { params, segment: r.segment, contactables: r.contactables, excluded: r.excluded, noConsentWithdrawn: r.noConsentWithdrawn };
  });
}

/**
 * Un cliente contactable real del segmento para la vista previa del mensaje (PRO-RN-12, la usa INC-10).
 * Datos mínimos: id del perfil y primer nombre. null si no hay contactables.
 */
export async function sampleContactable(actor: StaffActor, businessId: string, input: unknown, now: Date = new Date()) {
  assertPermission(actor, "promotion:manage", businessId);
  const params = parseInput(segmentInputSchema, input) as SegmentInput;
  return withTenant(businessId, async (tx) => {
    const r = await segmentReachTx(tx, businessId, params, now);
    const id = r.contactableProfileIds[0];
    if (!id) return null;
    const p = await tx.customerBusinessProfile.findUniqueOrThrow({ where: { id }, select: { id: true, displayName: true } });
    return { profileId: p.id, firstName: firstName(p.displayName) };
  });
}
