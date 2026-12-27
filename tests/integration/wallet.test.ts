/**
 * Integraciones de wallet SIN credenciales reales:
 *  - Apple: se firma un .pkpass real con certificados autofirmados generados aquí (node-forge).
 *    Valida estructura y firma PKCS#7, no la aceptación por Apple (eso exige un Pass Type ID real).
 *  - APNs y Google Wallet API se sustituyen por adaptadores simulados (solo en pruebas).
 */
import forge from "node-forge";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { resetEnvCache } from "@/server/env";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp } from "@/server/modules/loyalty/service";
import { appleAuthToken, buildApplePassJson } from "@/server/wallet/apple";
import { buildLoyaltyClass, DEFAULT_LOGO_PATH, GoogleApiError } from "@/server/wallet/google";
import {
  loadPassSource,
  appleLatestPass,
  appleRegisterDevice,
  appleUnregisterDevice,
  appleUpdatedSerials,
  backoffMs,
  issueApplePassForCustomer,
  MAX_SYNC_ATTEMPTS,
  processWalletSyncBatch,
  type WalletAdapters,
} from "@/server/wallet/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

function makeCerts() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const ca = forge.pki.createCertificate();
  ca.publicKey = keys.publicKey;
  ca.serialNumber = "01";
  ca.validity.notBefore = new Date(Date.now() - 86_400_000);
  ca.validity.notAfter = new Date(Date.now() + 86_400_000);
  ca.setSubject([{ name: "commonName", value: "Test WWDR" }]);
  ca.setIssuer([{ name: "commonName", value: "Test WWDR" }]);
  ca.setExtensions([{ name: "basicConstraints", cA: true }]);
  ca.sign(keys.privateKey, forge.md.sha256.create());

  const signerKeys = forge.pki.rsa.generateKeyPair(2048);
  const signer = forge.pki.createCertificate();
  signer.publicKey = signerKeys.publicKey;
  signer.serialNumber = "02";
  signer.validity.notBefore = ca.validity.notBefore;
  signer.validity.notAfter = ca.validity.notAfter;
  signer.setSubject([{ name: "commonName", value: "Pass Type ID: pass.test.miclubcr" }]);
  signer.setIssuer(ca.subject.attributes);
  signer.sign(keys.privateKey, forge.md.sha256.create());

  const b64 = (s: string) => Buffer.from(s).toString("base64");
  return {
    wwdr: b64(forge.pki.certificateToPem(ca)),
    cert: b64(forge.pki.certificateToPem(signer)),
    key: b64(forge.pki.privateKeyToPem(signerKeys.privateKey)),
  };
}

const SECRET = "x".repeat(40);
let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
let cardId: string;
let customer: { kind: "customer"; customerId: string; sessionId: string };

beforeAll(async () => {
  const certs = makeCerts();
  Object.assign(process.env, {
    WALLET_AUTH_SECRET: SECRET,
    APPLE_PASS_TYPE_ID: "pass.test.miclubcr",
    APPLE_TEAM_ID: "TEAMID1234",
    APPLE_PASS_CERT_PEM_BASE64: certs.cert,
    APPLE_PASS_KEY_PEM_BASE64: certs.key,
    APPLE_WWDR_CERT_PEM_BASE64: certs.wwdr,
  });
  resetEnvCache();

  t = await createTenantWithStaff({ name: "Barbería Premium" });
  const p = await createActiveProgram(t.owner, t.business.id, { stampsRequired: 5, stampIcon: "✂️" });
  const j = await joinProgram(t.business.slug, p.id, { cedula: cedula(), name: "Diego", email: `w-${key().slice(2, 10)}@test.local`, acceptTerms: true }, ctx, null);
  if (j.status !== "SESSION_CREATED") throw new Error();
  cardId = j.cardId;
  const card = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId }, include: { profile: true } }));
  customer = { kind: "customer", customerId: card.profile.customerId, sessionId: "test" };
});

afterAll(async () => {
  for (const k of Object.keys(process.env)) if (k.startsWith("APPLE_") || k === "WALLET_AUTH_SECRET") delete process.env[k];
  resetEnvCache();
  await disconnectPrisma();
});

async function applePass() {
  return withTenant(t.business.id, (tx) => tx.walletPass.findUniqueOrThrow({ where: { cardId_platform: { cardId, platform: "APPLE" } } }));
}

describe("Google Wallet", () => {
  it("la clase siempre lleva programLogo (obligatorio): logo genérico si el negocio no subió imagen", async () => {
    const { source } = await withTenant(t.business.id, (tx) => loadPassSource(tx, cardId));
    const cfg = { issuerId: "3388000000000000000", clientEmail: "x", privateKey: "y", appUrl: "https://app.example.com" };
    const cls = buildLoyaltyClass(cfg, source, { logoKey: null, iconKey: null });
    expect(cls.programLogo?.sourceUri.uri).toBe(`https://app.example.com${DEFAULT_LOGO_PATH}`);
    const own = buildLoyaltyClass(cfg, source, { logoKey: null, iconKey: "b/icon.png" });
    expect(own.programLogo?.sourceUri.uri).toBe("https://app.example.com/api/files/b/icon.png");
  });
});

describe("Apple Wallet", () => {
  it("pass.json refleja el progreso con campos nativos (sin HTML)", () => {
    const json = buildApplePassJson(
      { passTypeId: "pass.x", teamId: "T", authSecret: SECRET, webServiceURL: "https://app/api/wallet/apple" },
      "sca_serial",
      {
        card: { id: "c", publicCode: "ABCDE12345FGHJK67890", status: "ACTIVE", stampCount: 4, cycle: 1 },
        program: { id: "p", name: "Corte gratis", stampsRequired: 9, rewardDescription: "1 corte", terms: null, stampIcon: "✂️" },
        business: { id: "b", name: "Barbería", primaryColor: "#111111", secondaryColor: "#F59E0B" },
        customerName: "Diego",
        rewardAvailable: false,
      },
    );
    expect(json.storeCard.primaryFields[0]!.value).toBe("4 / 9");
    expect(json.barcodes[0]!.message).toBe("ABCDE12345FGHJK67890");
    expect(json.authenticationToken).toBe(appleAuthToken(SECRET, "sca_serial"));
  });

  it("genera un .pkpass firmado (zip con pass.json, manifest.json y signature)", async () => {
    const buf = await issueApplePassForCustomer(customer, cardId);
    expect(buf.subarray(0, 2).toString()).toBe("PK"); // cabecera zip
    const text = buf.toString("latin1");
    for (const f of ["pass.json", "manifest.json", "signature", "icon.png", "logo.png"]) expect(text).toContain(f);
  });

  it("no emite pases de tarjetas ajenas", async () => {
    await expect(issueApplePassForCustomer({ kind: "customer", customerId: "00000000-0000-7000-8000-000000000000", sessionId: "x" }, cardId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("servicio web: registro solo con authenticationToken válido; seriales actualizados; 304", async () => {
    const pass = await applePass();
    const auth = `ApplePass ${appleAuthToken(SECRET, pass.externalId)}`;
    expect(await appleRegisterDevice("pass.test.miclubcr", pass.externalId, "device1", "abc123pushtoken", "ApplePass malo")).toBe(401);
    expect(await appleRegisterDevice("pass.otro", pass.externalId, "device1", "abc123pushtoken", auth)).toBe(401);
    expect(await appleRegisterDevice("pass.test.miclubcr", pass.externalId, "device1", "abc123pushtoken", auth)).toBe(201);
    expect(await appleRegisterDevice("pass.test.miclubcr", pass.externalId, "device1", "abc123pushtoken", auth)).toBe(200);

    const serials = await appleUpdatedSerials("pass.test.miclubcr", "device1", null);
    expect(serials?.serialNumbers).toEqual([pass.externalId]);
    expect(await appleUpdatedSerials("pass.test.miclubcr", "device1", serials!.lastUpdated)).toBeNull();

    const latest = await appleLatestPass("pass.test.miclubcr", pass.externalId, auth, null);
    expect(latest.status).toBe(200);
    const notModified = await appleLatestPass("pass.test.miclubcr", pass.externalId, auth, new Date(Date.now() + 60_000).toUTCString());
    expect(notModified.status).toBe(304);
    expect((await appleLatestPass("pass.test.miclubcr", pass.externalId, null, null)).status).toBe(401);
  });

  it("al baja de registro deja de recibir actualizaciones", async () => {
    const pass = await applePass();
    const auth = `ApplePass ${appleAuthToken(SECRET, pass.externalId)}`;
    await appleRegisterDevice("pass.test.miclubcr", pass.externalId, "device2", "tokentwo123", auth);
    expect(await appleUnregisterDevice("pass.test.miclubcr", pass.externalId, "device2", auth)).toBe(200);
    const left = await withTenant(t.business.id, (tx) => tx.appleDeviceRegistration.count({ where: { passId: pass.id, deviceLibraryId: "device2" } }));
    expect(left).toBe(0);
  });
});

describe("Sincronización (transactional outbox)", () => {
  function adapters(overrides: { push?: WalletAdapters["apple"]["push"]; googleSync?: WalletAdapters["google"]["sync"] } = {}): WalletAdapters {
    return {
      apple: { config: () => ({ passTypeId: "pass.test.miclubcr", teamId: "T", signerCert: "", signerKey: "", wwdr: "", authSecret: SECRET, webServiceURL: "" }), push: overrides.push ?? vi.fn(async () => ({ invalid: [], failed: 0 })) },
      google: { config: () => null, sync: overrides.googleSync ?? vi.fn() },
    };
  }

  async function pendingEvents() {
    return withPlatform((tx) => tx.walletSyncEvent.findMany({ where: { cardId }, orderBy: { createdAt: "asc" } }));
  }

  it("el sello crea un evento en la misma transacción y el worker actualiza el pase", async () => {
    await withPlatform((tx) => tx.walletSyncEvent.deleteMany({ where: { cardId } }));
    const before = await applePass();
    await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    const events = await pendingEvents();
    expect(events).toHaveLength(1);
    expect(events[0]!.status).toBe("PENDING");

    const push = vi.fn(async () => ({ invalid: ["abc123pushtoken"], failed: 0 }));
    const r = await processWalletSyncBatch(50, adapters({ push }));
    expect(r.succeeded).toBeGreaterThanOrEqual(1);
    expect(push).toHaveBeenCalledWith(expect.anything(), ["abc123pushtoken"]);
    const after = await applePass();
    expect(after.passUpdatedAt.getTime()).toBeGreaterThan(before.passUpdatedAt.getTime());
    expect((await pendingEvents())[0]!.status).toBe("SUCCEEDED");
    // El token inválido (410) se eliminó
    const regs = await withTenant(t.business.id, (tx) => tx.appleDeviceRegistration.count({ where: { passId: after.id } }));
    expect(regs).toBe(0);
  });

  it("error temporal → FAILED con reintento programado (backoff); el sello no se ve afectado", async () => {
    await withPlatform((tx) => tx.walletSyncEvent.deleteMany({ where: { cardId } }));
    await withPlatform((tx) => tx.businessSettings.update({ where: { businessId: t.business.id }, data: { stampCooldownSeconds: 0 } }));
    const stamp = await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    expect(stamp.replayed).toBe(false);
    const r = await processWalletSyncBatch(50, adapters({ push: vi.fn(async () => ({ invalid: [], failed: 1 })) }));
    expect(r.failed).toBe(1);
    const [ev] = await pendingEvents();
    expect(ev!.status).toBe("FAILED");
    expect(ev!.attempts).toBe(1);
    expect(ev!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 10_000);
  });

  it("tras MAX_SYNC_ATTEMPTS el evento pasa a DEAD", async () => {
    const [ev] = await pendingEvents();
    await withPlatform((tx) => tx.walletSyncEvent.update({ where: { id: ev!.id }, data: { attempts: MAX_SYNC_ATTEMPTS - 1, nextAttemptAt: new Date(0) } }));
    const r = await processWalletSyncBatch(50, adapters({ push: vi.fn(async () => ({ invalid: [], failed: 1 })) }));
    expect(r.dead).toBe(1);
    expect((await pendingEvents())[0]!.status).toBe("DEAD");
  });

  it("un error permanente de Google (4xx) no se reintenta", async () => {
    await withTenant(t.business.id, (tx) => tx.walletPass.create({ data: { businessId: t.business.id, cardId, platform: "GOOGLE", externalId: `scg_${key()}` } }));
    await withPlatform((tx) => tx.walletSyncEvent.deleteMany({ where: { cardId } }));
    await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    const a = adapters();
    a.google = {
      config: () => ({ issuerId: "1", clientEmail: "x", privateKey: "y", appUrl: "https://x" }),
      sync: vi.fn(async () => {
        throw new GoogleApiError(403, "forbidden");
      }),
    };
    const r = await processWalletSyncBatch(50, a);
    expect(r.dead).toBe(1);
  });

  it("backoff exponencial con jitter y tope de 1 h", () => {
    const mid = () => 0.5;
    expect(backoffMs(1, mid)).toBe(30_000);
    expect(backoffMs(2, mid)).toBe(60_000);
    expect(backoffMs(20, mid)).toBe(3_600_000);
  });
});
