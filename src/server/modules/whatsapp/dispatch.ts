/**
 * Envío de los mensajes automáticos. Lo llaman el worker, el cron (`POST /api/cron/whatsapp`) y el botón del admin.
 *
 * 1. Crea los recordatorios que ya tocan. 2. Envía los pendientes de uno en uno, revalidando la cita.
 * Preferimos no enviar antes que enviar dos veces: si no se sabe si un mensaje salió, no se reintenta.
 */
import { randomUUID } from "node:crypto";
import type { WhatsappMessageKind } from "@/generated/prisma/enums";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { logger } from "@/server/lib/logger";
import { reminderPhone } from "@/server/modules/barbershop/reminder";
import { moduleEnabled } from "@/server/modules/barbershop/service";
import { hasSubscriptionAccess } from "@/server/modules/businesses/subscription";
import { cloudApi, WhatsappApiError, type CloudApi, type MetaCredentials } from "./cloud-api";
import { metaCredentials } from "./credentials";
import { MAX_SEND_ATTEMPTS, retryDelayMs, TEMPLATES, templateParams, type AppointmentMessageKind, type FailureReason, type SkipReason } from "./domain";

interface Claimed {
  id: string;
  business_id: string;
  appointment_id: string;
  kind: WhatsappMessageKind;
  appointment_starts_at: Date;
  attempts: number;
}

type Prepared = { ok: true; simulated: boolean; credentials: MetaCredentials | null; toE164: string; params: string[] } | { ok: false; reason: SkipReason };

/**
 * Recordatorios que ya tocan. No se crea si la cita se agendó o se confirmó por WhatsApp dentro de ese mismo plazo:
 * el cliente acaba de recibir esos datos.
 */
async function scheduleReminders(now: Date, businessId: string | null): Promise<number> {
  return withPlatform((tx) =>
    tx.$executeRaw`
      INSERT INTO whatsapp_messages (id, business_id, appointment_id, kind, appointment_starts_at, next_attempt_at, created_at, updated_at)
      SELECT gen_random_uuid(), a.business_id, a.id, 'REMINDER', a.starts_at, ${now}, ${now}, ${now}
      FROM whatsapp_accounts w
      JOIN businesses b ON b.id = w.business_id
      JOIN appointments a ON a.business_id = w.business_id
      WHERE w.mode <> 'OFF' AND w.reminder_enabled
        AND (${businessId}::uuid IS NULL OR w.business_id = ${businessId}::uuid)
        AND b.status = 'ACTIVE' AND GREATEST(b.trial_ends_at, b.paid_until) > ${now}
        AND a.status IN ('PENDING', 'CONFIRMED')
        AND a.starts_at > ${now} AND a.starts_at <= ${now}::timestamptz + make_interval(hours => w.reminder_hours)
        AND a.created_at <= a.starts_at - make_interval(hours => w.reminder_hours)
        AND NOT EXISTS (
          SELECT 1 FROM whatsapp_messages m
          WHERE m.appointment_id = a.id AND m.appointment_starts_at = a.starts_at
            AND (m.kind = 'REMINDER' OR (m.kind = 'CONFIRMATION' AND m.status NOT IN ('FAILED', 'SKIPPED')
              AND m.created_at > a.starts_at - make_interval(hours => w.reminder_hours)))
        )
      ORDER BY a.starts_at
      LIMIT 500
      ON CONFLICT DO NOTHING`,
  );
}

async function claimOne(now: Date, businessId: string | null): Promise<Claimed | null> {
  const rows = await withPlatform((tx) =>
    tx.$queryRaw<Claimed[]>`
      UPDATE whatsapp_messages SET status = 'SENDING', attempts = attempts + 1, locked_until = now() + interval '2 minutes', updated_at = now()
      WHERE id = (
        SELECT id FROM whatsapp_messages
        WHERE status = 'QUEUED' AND next_attempt_at <= ${now}
          AND (${businessId}::uuid IS NULL OR business_id = ${businessId}::uuid)
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING id, business_id, appointment_id, kind, appointment_starts_at, attempts`,
  );
  return rows[0] ?? null;
}

/** Revalida todo con los datos actuales: la cita, el negocio, el teléfono y "no contactar". */
async function prepare(m: Claimed, now: Date): Promise<Prepared> {
  const skip = (reason: SkipReason): Prepared => ({ ok: false, reason });
  return withTenant(m.business_id, async (tx) => {
    const account = await tx.whatsappAccount.findUnique({ where: { businessId: m.business_id } });
    const kind = m.kind as AppointmentMessageKind;
    const enabled = kind === "CONFIRMATION" ? account?.confirmationEnabled : account?.reminderEnabled;
    if (!account || account.mode === "OFF" || !enabled) return skip("OFF");
    const business = await tx.business.findUniqueOrThrow({
      where: { id: m.business_id },
      select: { name: true, country: true, timezone: true, status: true, trialEndsAt: true, paidUntil: true },
    });
    if (business.status !== "ACTIVE" || !hasSubscriptionAccess(business, now) || !(await moduleEnabled(tx, m.business_id))) return skip("BUSINESS_INACTIVE");
    const a = await tx.appointment.findFirst({
      where: { id: m.appointment_id, businessId: m.business_id },
      include: { profile: { select: { displayName: true, phoneE164: true, anonymizedAt: true } }, professional: { select: { name: true } } },
    });
    const statusOk = a && (a.status === "CONFIRMED" || (kind === "REMINDER" && a.status === "PENDING"));
    if (!statusOk || a.startsAt.getTime() !== m.appointment_starts_at.getTime()) return skip("APPOINTMENT_CHANGED");
    if (a.startsAt.getTime() <= now.getTime()) return skip("PAST");
    const phone = reminderPhone({ profile: a.profile, guestPhone: a.guestPhone, country: business.country });
    if (!phone.ok) return skip(phone.problem);
    if (await tx.contactExclusion.findFirst({ where: { businessId: m.business_id, phoneE164: phone.e164, removedAt: null }, select: { id: true } })) return skip("NO_CONTACT");
    const simulated = account.mode === "SIMULATED";
    const credentials = simulated ? null : metaCredentials(account);
    if (!simulated) {
      if (!credentials) return skip("NOT_CONFIGURED");
      if ((kind === "CONFIRMATION" ? account.confirmationTemplateStatus : account.reminderTemplateStatus) !== "APPROVED") return skip("TEMPLATE_NOT_APPROVED");
    }
    const params = templateParams({
      customerName: a.profile ? a.profile.displayName : (a.guestName ?? ""),
      businessName: business.name,
      serviceName: a.serviceName,
      professionalName: a.professional.name,
      startsAt: a.startsAt,
      timezone: business.timezone,
    });
    return { ok: true, simulated, credentials, toE164: phone.e164, params };
  });
}

/** Envía por Meta o lo simula. Los teléfonos terminados en 0000 fallan en simulado, para poder ver un error. */
export async function deliver(
  api: CloudApi,
  p: { simulated: boolean; credentials: MetaCredentials | null; toE164: string; params: readonly string[] },
  kind: AppointmentMessageKind,
): Promise<{ id: string }> {
  if (p.simulated) {
    if (p.toE164.endsWith("0000")) throw new WhatsappApiError("NOT_ON_WHATSAPP", false, false);
    return { id: `sim_${randomUUID()}` };
  }
  if (!p.credentials) throw new WhatsappApiError("AUTH", false, true);
  const tpl = TEMPLATES[kind];
  return api.sendTemplate(p.credentials, { toE164: p.toE164, name: tpl.name, language: tpl.language, params: p.params });
}

export interface DispatchResult {
  reminders: number;
  sent: number;
  skipped: number;
  failed: number;
  retried: number;
}

export async function processWhatsappBatch(opts: { limit?: number; businessId?: string; api?: CloudApi; now?: Date; budgetMs?: number } = {}): Promise<DispatchResult> {
  const { limit = 50, businessId = null, api = cloudApi, budgetMs = 20_000 } = opts;
  const now = opts.now ?? new Date();
  const started = Date.now();
  const r: DispatchResult = { reminders: 0, sent: 0, skipped: 0, failed: 0, retried: 0 };

  await withPlatform(async (tx) => {
    // El proceso murió a mitad de un envío: no se sabe si salió, así que no se repite.
    await tx.whatsappMessage.updateMany({ where: { status: "SENDING", lockedUntil: { lt: new Date() } }, data: { status: "FAILED", reason: "UNKNOWN_RESULT" satisfies FailureReason, lockedUntil: null } });
    // Los simulados avanzan un estado por pasada, como si llegaran los avisos de Meta.
    await tx.$executeRaw`
      UPDATE whatsapp_messages SET
        status = CASE WHEN status = 'SENT' THEN 'DELIVERED' ELSE 'READ' END::"WhatsappMessageStatus",
        delivered_at = COALESCE(delivered_at, ${now}),
        read_at = CASE WHEN status = 'DELIVERED' THEN ${now}::timestamptz END,
        updated_at = now()
      WHERE simulated AND status IN ('SENT', 'DELIVERED') AND (${businessId}::uuid IS NULL OR business_id = ${businessId}::uuid)`;
  });
  r.reminders = await scheduleReminders(now, businessId);

  for (let i = 0; i < limit && Date.now() - started < budgetMs; i++) {
    const m = await claimOne(now, businessId);
    if (!m) break;
    let simulated = false;
    try {
      const p = await prepare(m, now);
      if (!p.ok) {
        r.skipped++;
        await withPlatform((tx) => tx.whatsappMessage.update({ where: { id: m.id }, data: { status: "SKIPPED", reason: p.reason, lockedUntil: null } }));
        continue;
      }
      simulated = p.simulated;
      const { id } = await deliver(api, p, m.kind as AppointmentMessageKind);
      r.sent++;
      await withPlatform((tx) => tx.whatsappMessage.update({ where: { id: m.id }, data: { status: "SENT", simulated, providerMessageId: id, sentAt: now, reason: null, providerErrorCode: null, lockedUntil: null } }));
    } catch (e) {
      if (!(e instanceof WhatsappApiError)) logger.error({ err: e, messageId: m.id }, "whatsapp.unexpected");
      // Un error nuestro (p. ej. de la base) tampoco dice si el mensaje salió.
      const f = e instanceof WhatsappApiError ? e : new WhatsappApiError("UNKNOWN_RESULT", false, false);
      const retry = f.retryable && m.attempts < MAX_SEND_ATTEMPTS;
      if (retry) r.retried++;
      else r.failed++;
      await withPlatform(async (tx) => {
        await tx.whatsappMessage.update({
          where: { id: m.id },
          data: { status: retry ? "QUEUED" : "FAILED", simulated, reason: f.reason, providerErrorCode: f.code, lockedUntil: null, nextAttemptAt: new Date(now.getTime() + retryDelayMs(m.attempts)) },
        });
        if (f.account) await tx.whatsappAccount.updateMany({ where: { businessId: m.business_id }, data: { lastError: f.reason } });
      });
      logger.warn({ messageId: m.id, businessId: m.business_id, reason: f.reason, code: f.code, retry }, "whatsapp.failed");
    }
  }
  if (r.sent || r.skipped || r.failed || r.retried) logger.info(r, "whatsapp.batch");
  return r;
}
