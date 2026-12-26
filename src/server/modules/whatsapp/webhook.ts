/** Avisos de Meta de UN negocio (`/api/webhooks/whatsapp/<id del negocio>`), firmados con el App Secret de su app. */
import { safeEqual } from "@/server/auth/crypto";
import { withTenant } from "@/server/db/tenant";
import { openSecret } from "@/server/lib/secret-box";
import { uuidSchema } from "@/server/lib/validation";
import { secretContext } from "./credentials";
import { ACCEPTED_FROM, classifyMetaError, parseWebhook, TEMPLATES, validSignature } from "./domain";

async function account(businessId: string) {
  if (!uuidSchema.safeParse(businessId).success) return null;
  return withTenant(businessId, (tx) => tx.whatsappAccount.findUnique({ where: { businessId } }));
}

/** GET de Meta al guardar la URL: devuelve el reto si el token coincide. */
export async function verifyWebhook(businessId: string, q: URLSearchParams): Promise<string | null> {
  const a = await account(businessId);
  const ok = a && q.get("hub.mode") === "subscribe" && safeEqual(q.get("hub.verify_token") ?? "", a.verifyToken);
  return ok ? (q.get("hub.challenge") ?? "") : null;
}

/** false = firma inválida o negocio sin WhatsApp (no se distingue). Repetidos y desordenados no cambian nada. */
export async function receiveWebhook(businessId: string, rawBody: string, signature: string | null, now: Date = new Date()): Promise<boolean> {
  const a = await account(businessId);
  const appSecret = a && openSecret(a.appSecretEnc, secretContext(businessId, "app_secret"));
  if (!a || !appSecret || !validSignature(rawBody, signature, appSecret)) return false;
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return true; // firmado pero ilegible: repetirlo no ayudaría
  }
  const events = parseWebhook(body, now);
  await withTenant(businessId, async (tx) => {
    for (const s of events.statuses) {
      if (s.phoneNumberId !== a.phoneNumberId) continue;
      const failed = s.status === "FAILED" ? classifyMetaError(s.errorCode, 200) : null;
      await tx.whatsappMessage.updateMany({
        where: { businessId, simulated: false, providerMessageId: s.id, status: { in: ACCEPTED_FROM[s.status] } },
        data: {
          status: s.status,
          ...(s.status === "DELIVERED" ? { deliveredAt: s.at } : {}),
          ...(s.status === "READ" ? { readAt: s.at } : {}),
          ...(failed ? { reason: failed.reason, providerErrorCode: s.errorCode } : {}),
        },
      });
      if (failed?.account) await tx.whatsappAccount.update({ where: { businessId }, data: { lastError: failed.reason } });
    }
    for (const e of events.templates) {
      if (e.wabaId !== a.wabaId) continue;
      const status = e.event === "REINSTATED" ? "APPROVED" : e.event;
      if (e.name === TEMPLATES.CONFIRMATION.name) await tx.whatsappAccount.update({ where: { businessId }, data: { confirmationTemplateStatus: status } });
      if (e.name === TEMPLATES.REMINDER.name) await tx.whatsappAccount.update({ where: { businessId }, data: { reminderTemplateStatus: status } });
    }
  });
  return true;
}
