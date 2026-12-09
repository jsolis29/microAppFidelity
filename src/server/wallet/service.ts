import type { WalletPlatform } from "@/generated/prisma/enums";
import { generateToken } from "@/server/auth/crypto";
import type { CustomerActor } from "@/server/auth/rbac";
import { withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { errors } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { appleConfig, generateApplePass, requireAppleConfig, sendApplePushes, verifyAppleAuthHeader, type AppleConfig } from "./apple";
import { buildLoyaltyClass, buildLoyaltyObject, buildSaveUrl, GoogleApiError, googleConfig, requireGoogleConfig, syncGoogleObject, type GoogleConfig } from "./google";
import type { PassSource } from "./pass-content";

// ───────────────────────── Datos del pase ─────────────────────────

export async function loadPassSource(tx: Tx, cardId: string) {
  const card = await tx.loyaltyCard.findUniqueOrThrow({
    where: { id: cardId },
    include: {
      program: { select: { id: true, name: true, stampsRequired: true, rewardDescription: true, terms: true, stampIcon: true } },
      business: { select: { id: true, name: true, primaryColor: true, secondaryColor: true, logoKey: true, iconKey: true } },
      profile: { select: { displayName: true } },
      rewards: { where: { status: "AVAILABLE" }, select: { id: true } },
    },
  });
  const source: PassSource = {
    card: { id: card.id, publicCode: card.publicCode, status: card.status, stampCount: card.stampCount, cycle: card.cycle },
    program: card.program,
    business: card.business,
    customerName: card.profile.displayName,
    rewardAvailable: card.rewards.length > 0,
  };
  return { source, images: { logoKey: card.business.logoKey, iconKey: card.business.iconKey } };
}

/** Obtiene o crea el registro del pase de la tarjeta para la plataforma (idempotente ante concurrencia). */
async function ensureWalletPass(tx: Tx, businessId: string, cardId: string, platform: WalletPlatform) {
  const existing = await tx.walletPass.findUnique({ where: { cardId_platform: { cardId, platform } } });
  if (existing) return existing;
  try {
    return await tx.walletPass.create({
      data: { businessId, cardId, platform, externalId: `sc${platform === "APPLE" ? "a" : "g"}_${generateToken(18)}` },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return tx.walletPass.findUniqueOrThrow({ where: { cardId_platform: { cardId, platform } } });
    throw e;
  }
}

/** Resuelve una tarjeta del cliente autenticado (una ajena responde NOT_FOUND). */
async function customerCard(customer: CustomerActor, cardId: string) {
  const card = await withPlatform((tx) =>
    tx.loyaltyCard.findFirst({
      where: { id: cardId, profile: { customerId: customer.customerId, anonymizedAt: null }, status: { in: ["ACTIVE", "COMPLETED"] } },
      select: { id: true, businessId: true },
    }),
  );
  if (!card) throw errors.notFound("La tarjeta");
  return card;
}

// ───────────────────────── Emisión para el cliente ─────────────────────────

export async function issueApplePassForCustomer(customer: CustomerActor, cardId: string): Promise<Buffer> {
  const cfg = requireAppleConfig();
  const card = await customerCard(customer, cardId);
  const { pass, data } = await withTenant(card.businessId, async (tx) => {
    const pass = await ensureWalletPass(tx, card.businessId, card.id, "APPLE");
    await audit(tx, customer, { businessId: card.businessId, action: "wallet.apple_pass_issued", entityType: "card", entityId: card.id });
    return { pass, data: await loadPassSource(tx, card.id) };
  });
  return generateApplePass(cfg, pass.externalId, data.source, data.images);
}

export async function googleSaveUrlForCustomer(customer: CustomerActor, cardId: string): Promise<string> {
  const cfg = requireGoogleConfig();
  const card = await customerCard(customer, cardId);
  return withTenant(card.businessId, async (tx) => {
    const pass = await ensureWalletPass(tx, card.businessId, card.id, "GOOGLE");
    const { source, images } = await loadPassSource(tx, card.id);
    await audit(tx, customer, { businessId: card.businessId, action: "wallet.google_pass_issued", entityType: "card", entityId: card.id });
    return buildSaveUrl(cfg, buildLoyaltyClass(cfg, source, images), buildLoyaltyObject(cfg, pass.externalId, source));
  });
}

// ───────────────────────── Servicio web de Apple (PassKit Web Service) ─────────────────────────

/** Pase de Apple por número de serie, solo si el encabezado Authorization es válido. */
async function authenticatedApplePass(cfg: AppleConfig, passTypeId: string, serialNumber: string, authHeader: string | null) {
  if (passTypeId !== cfg.passTypeId || !/^sca_[A-Za-z0-9_-]{10,40}$/.test(serialNumber)) return null;
  if (!verifyAppleAuthHeader(cfg.authSecret, serialNumber, authHeader)) return null;
  return withPlatform((tx) => tx.walletPass.findFirst({ where: { externalId: serialNumber, platform: "APPLE" } }));
}

export async function appleRegisterDevice(passTypeId: string, serialNumber: string, deviceLibraryId: string, pushToken: unknown, authHeader: string | null): Promise<200 | 201 | 401 | 400> {
  const cfg = appleConfig();
  if (!cfg) return 401;
  const pass = await authenticatedApplePass(cfg, passTypeId, serialNumber, authHeader);
  if (!pass) return 401;
  if (typeof pushToken !== "string" || !/^[A-Za-z0-9]{10,200}$/.test(pushToken) || !/^[A-Za-z0-9_-]{1,200}$/.test(deviceLibraryId)) return 400;
  return withTenant(pass.businessId, async (tx) => {
    const existing = await tx.appleDeviceRegistration.findUnique({ where: { deviceLibraryId_passId: { deviceLibraryId, passId: pass.id } } });
    if (existing) {
      if (existing.pushToken !== pushToken) await tx.appleDeviceRegistration.update({ where: { id: existing.id }, data: { pushToken } });
      return 200 as const;
    }
    await tx.appleDeviceRegistration.create({ data: { businessId: pass.businessId, passId: pass.id, deviceLibraryId, pushToken } });
    return 201 as const;
  });
}

export async function appleUnregisterDevice(passTypeId: string, serialNumber: string, deviceLibraryId: string, authHeader: string | null): Promise<200 | 401> {
  const cfg = appleConfig();
  if (!cfg) return 401;
  const pass = await authenticatedApplePass(cfg, passTypeId, serialNumber, authHeader);
  if (!pass) return 401;
  await withTenant(pass.businessId, (tx) => tx.appleDeviceRegistration.deleteMany({ where: { passId: pass.id, deviceLibraryId } }));
  return 200;
}

/** Seriales actualizados para un dispositivo desde `passesUpdatedSince` (marca opaca = epoch ms). */
export async function appleUpdatedSerials(passTypeId: string, deviceLibraryId: string, passesUpdatedSince: string | null) {
  const cfg = appleConfig();
  if (!cfg || passTypeId !== cfg.passTypeId) return null;
  const since = passesUpdatedSince && /^\d{1,16}$/.test(passesUpdatedSince) ? new Date(Number(passesUpdatedSince)) : null;
  const passes = await withPlatform((tx) =>
    tx.walletPass.findMany({
      where: { platform: "APPLE", registrations: { some: { deviceLibraryId } }, ...(since ? { passUpdatedAt: { gt: since } } : {}) },
      select: { externalId: true, passUpdatedAt: true },
    }),
  );
  if (passes.length === 0) return null;
  const last = Math.max(...passes.map((p) => p.passUpdatedAt.getTime()));
  return { serialNumbers: passes.map((p) => p.externalId), lastUpdated: String(last) };
}

export async function appleLatestPass(passTypeId: string, serialNumber: string, authHeader: string | null, ifModifiedSince: string | null) {
  const cfg = appleConfig();
  if (!cfg) return { status: 401 as const };
  const pass = await authenticatedApplePass(cfg, passTypeId, serialNumber, authHeader);
  if (!pass) return { status: 401 as const };
  const lastModified = new Date(Math.floor(pass.passUpdatedAt.getTime() / 1000) * 1000);
  if (ifModifiedSince && new Date(ifModifiedSince).getTime() >= lastModified.getTime()) return { status: 304 as const };
  const data = await withTenant(pass.businessId, (tx) => loadPassSource(tx, pass.cardId));
  return { status: 200 as const, body: await generateApplePass(cfg, pass.externalId, data.source, data.images), lastModified };
}

// ───────────────────────── Worker de sincronización (outbox) ─────────────────────────

export const MAX_SYNC_ATTEMPTS = 8;

/** Backoff exponencial con jitter: 30 s, 1 min, 2 min… hasta 1 h. */
export function backoffMs(attempt: number, random = Math.random): number {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
  return Math.round(base * (0.8 + random() * 0.4));
}

export interface WalletAdapters {
  apple: { config: () => AppleConfig | null; push: typeof sendApplePushes };
  google: { config: () => GoogleConfig | null; sync: typeof syncGoogleObject };
}

const defaultAdapters: WalletAdapters = {
  apple: { config: appleConfig, push: sendApplePushes },
  google: { config: googleConfig, sync: syncGoogleObject },
};

class RetryableError extends Error {}

/** Procesa un evento: idempotente (lee el estado ACTUAL de la tarjeta, no el del momento del evento). */
async function processEvent(event: { id: string; businessId: string; cardId: string }, adapters: WalletAdapters) {
  const { passes, data } = await withTenant(event.businessId, async (tx) => ({
    passes: await tx.walletPass.findMany({ where: { cardId: event.cardId }, include: { registrations: true } }),
    data: await loadPassSource(tx, event.cardId),
  }));

  for (const pass of passes) {
    if (pass.platform === "APPLE") {
      const cfg = adapters.apple.config();
      if (!cfg) throw new RetryableError("Apple Wallet no configurado");
      // 1) marca el pase como modificado (lo usan GET /passes y /registrations)  2) notifica a los dispositivos
      await withTenant(event.businessId, (tx) => tx.walletPass.update({ where: { id: pass.id }, data: { passUpdatedAt: new Date() } }));
      const { invalid, failed } = await adapters.apple.push(cfg, pass.registrations.map((r) => r.pushToken));
      if (invalid.length) {
        await withTenant(event.businessId, (tx) => tx.appleDeviceRegistration.deleteMany({ where: { passId: pass.id, pushToken: { in: invalid } } }));
      }
      if (failed > 0) throw new RetryableError(`APNs: ${failed} envíos fallidos`);
    } else {
      const cfg = adapters.google.config();
      if (!cfg) throw new RetryableError("Google Wallet no configurado");
      try {
        await adapters.google.sync(cfg, pass.externalId, data.source, data.images);
      } catch (e) {
        if (e instanceof GoogleApiError && !e.retryable) throw e; // permanente
        throw new RetryableError(e instanceof Error ? e.message : "Error de Google Wallet");
      }
    }
  }
}

/**
 * Toma un lote de eventos pendientes (FOR UPDATE SKIP LOCKED: varias instancias del worker no
 * procesan el mismo evento), los procesa y registra el resultado.
 */
export async function processWalletSyncBatch(limit = 20, adapters: WalletAdapters = defaultAdapters) {
  const claimed = await withPlatform((tx) =>
    tx.$queryRaw<{ id: string; business_id: string; card_id: string; attempts: number }[]>`
      UPDATE wallet_sync_events SET status = 'PROCESSING', locked_until = now() + interval '2 minutes'
      WHERE id IN (
        SELECT id FROM wallet_sync_events
        WHERE (status IN ('PENDING', 'FAILED') AND next_attempt_at <= now())
           OR (status = 'PROCESSING' AND locked_until < now())
        ORDER BY next_attempt_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, business_id, card_id, attempts`,
  );

  const result = { processed: 0, succeeded: 0, failed: 0, dead: 0 };
  for (const ev of claimed) {
    result.processed++;
    try {
      await processEvent({ id: ev.id, businessId: ev.business_id, cardId: ev.card_id }, adapters);
      await withPlatform((tx) =>
        tx.walletSyncEvent.update({ where: { id: ev.id }, data: { status: "SUCCEEDED", processedAt: new Date(), lockedUntil: null, lastError: null, attempts: ev.attempts + 1 } }),
      );
      result.succeeded++;
    } catch (e) {
      const attempts = ev.attempts + 1;
      const permanent = !(e instanceof RetryableError);
      const dead = permanent || attempts >= MAX_SYNC_ATTEMPTS;
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      await withPlatform((tx) =>
        tx.walletSyncEvent.update({
          where: { id: ev.id },
          data: { status: dead ? "DEAD" : "FAILED", attempts, lastError: message, lockedUntil: null, nextAttemptAt: new Date(Date.now() + backoffMs(attempts)) },
        }),
      );
      logger.warn({ eventId: ev.id, cardId: ev.card_id, attempts, dead, error: message }, "wallet_sync.failed");
      if (dead) result.dead++;
      else result.failed++;
    }
  }
  if (result.processed) logger.info(result, "wallet_sync.batch");
  return result;
}

/** Métricas para monitoreo (super admin / health). */
export async function walletSyncStats() {
  return withPlatform(async (tx) => {
    const rows = await tx.walletSyncEvent.groupBy({ by: ["status"], _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<string, number>>;
  });
}
