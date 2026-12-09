import { createHmac } from "node:crypto";
import http2 from "node:http2";
import { PKPass } from "passkit-generator";
import sharp from "sharp";
import { safeEqual } from "@/server/auth/crypto";
import { env } from "@/server/env";
import { errors } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { readStoredFile } from "@/server/storage";
import { hexToRgb, readableOn, stampRow, stampsText, statusLine, type PassSource } from "./pass-content";

/**
 * Apple Wallet (PassKit): pases .pkpass firmados + servicio web de actualización + APNs.
 * Credenciales SOLO en variables de entorno del servidor. Ver docs/WALLETS.md.
 */
export interface AppleConfig {
  passTypeId: string;
  teamId: string;
  signerCert: string;
  signerKey: string;
  signerKeyPassphrase?: string;
  wwdr: string;
  authSecret: string;
  webServiceURL: string;
}

const b64 = (v: string) => Buffer.from(v, "base64").toString("utf8");

export function appleConfig(): AppleConfig | null {
  const e = env();
  if (!e.APPLE_PASS_TYPE_ID || !e.APPLE_TEAM_ID || !e.APPLE_PASS_CERT_PEM_BASE64 || !e.APPLE_PASS_KEY_PEM_BASE64 || !e.APPLE_WWDR_CERT_PEM_BASE64) return null;
  if (!e.WALLET_AUTH_SECRET || e.WALLET_AUTH_SECRET.length < 32) return null;
  return {
    passTypeId: e.APPLE_PASS_TYPE_ID,
    teamId: e.APPLE_TEAM_ID,
    signerCert: b64(e.APPLE_PASS_CERT_PEM_BASE64),
    signerKey: b64(e.APPLE_PASS_KEY_PEM_BASE64),
    signerKeyPassphrase: e.APPLE_PASS_KEY_PASSPHRASE,
    wwdr: b64(e.APPLE_WWDR_CERT_PEM_BASE64),
    authSecret: e.WALLET_AUTH_SECRET,
    webServiceURL: `${e.APP_URL}/api/wallet/apple`,
  };
}

export function requireAppleConfig(): AppleConfig {
  const cfg = appleConfig();
  if (!cfg) throw errors.notConfigured("Apple Wallet");
  return cfg;
}

/** authenticationToken derivado (HMAC): estable para el pase, verificable sin almacenarlo en claro. */
export function appleAuthToken(secret: string, serialNumber: string): string {
  return createHmac("sha256", secret).update(`apple-pass:${serialNumber}`).digest("base64url");
}

export function verifyAppleAuthHeader(secret: string, serialNumber: string, header: string | null): boolean {
  if (!header?.startsWith("ApplePass ")) return false;
  return safeEqual(header.slice("ApplePass ".length).trim(), appleAuthToken(secret, serialNumber));
}

/** pass.json para una tarjeta de sellos (storeCard). Función pura. */
export function buildApplePassJson(cfg: Pick<AppleConfig, "passTypeId" | "teamId" | "authSecret" | "webServiceURL">, serialNumber: string, s: PassSource) {
  const fg = readableOn(s.business.primaryColor);
  return {
    formatVersion: 1,
    passTypeIdentifier: cfg.passTypeId,
    teamIdentifier: cfg.teamId,
    serialNumber,
    authenticationToken: appleAuthToken(cfg.authSecret, serialNumber),
    webServiceURL: cfg.webServiceURL,
    organizationName: s.business.name,
    description: `${s.business.name} · ${s.program.name}`,
    logoText: s.business.name,
    backgroundColor: hexToRgb(s.business.primaryColor),
    foregroundColor: hexToRgb(fg),
    labelColor: hexToRgb(fg === "#FFFFFF" ? s.business.secondaryColor : "#4B5563"),
    sharingProhibited: true,
    voided: s.card.status === "REVOKED" || s.card.status === "EXPIRED",
    storeCard: {
      headerFields: [{ key: "status", label: "ESTADO", value: statusLine(s), changeMessage: "%@" }],
      primaryFields: [{ key: "stamps", label: s.program.name.toUpperCase(), value: stampsText(s), changeMessage: "Tus sellos: %@" }],
      secondaryFields: [{ key: "row", label: "SELLOS", value: stampRow(s) }],
      auxiliaryFields: [
        { key: "reward", label: "RECOMPENSA", value: s.program.rewardDescription },
        { key: "customer", label: "CLIENTE", value: s.customerName },
      ],
      backFields: [
        { key: "code", label: "Código de tarjeta", value: s.card.publicCode },
        { key: "how", label: "Cómo funciona", value: `Muestra este pase en caja. Al juntar ${s.program.stampsRequired} sellos obtienes: ${s.program.rewardDescription}.` },
        ...(s.program.terms ? [{ key: "terms", label: "Términos", value: s.program.terms }] : []),
      ],
    },
    barcodes: [{ format: "PKBarcodeFormatQR", message: s.card.publicCode, messageEncoding: "iso-8859-1", altText: s.card.publicCode.match(/.{1,5}/g)?.join(" ") }],
  };
}

async function imageSet(business: { name: string; primaryColor: string; secondaryColor: string }, iconKey: string | null, logoKey: string | null) {
  const base =
    (iconKey && (await readStoredFile(iconKey))) ||
    (await sharp({ create: { width: 512, height: 512, channels: 4, background: business.secondaryColor } }).png().toBuffer());
  const logoSrc = (logoKey && (await readStoredFile(logoKey))) || base;
  const png = (src: Buffer, w: number, h: number, fit: "cover" | "inside") => sharp(src).resize({ width: w, height: h, fit, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return {
    "icon.png": await png(base, 29, 29, "cover"),
    "icon@2x.png": await png(base, 58, 58, "cover"),
    "icon@3x.png": await png(base, 87, 87, "cover"),
    "logo.png": await png(logoSrc, 160, 50, "inside"),
    "logo@2x.png": await png(logoSrc, 320, 100, "inside"),
  };
}

/** Genera el .pkpass firmado. */
export async function generateApplePass(cfg: AppleConfig, serialNumber: string, s: PassSource, images: { iconKey: string | null; logoKey: string | null }): Promise<Buffer> {
  const pass = new PKPass(
    { "pass.json": Buffer.from(JSON.stringify(buildApplePassJson(cfg, serialNumber, s))), ...(await imageSet(s.business, images.iconKey, images.logoKey)) },
    { wwdr: cfg.wwdr, signerCert: cfg.signerCert, signerKey: cfg.signerKey, signerKeyPassphrase: cfg.signerKeyPassphrase },
  );
  return pass.getAsBuffer();
}

/**
 * Notificación de actualización vía APNs (HTTP/2, autenticación con el certificado del Pass Type ID).
 * El cuerpo es vacío: el dispositivo consulta después el servicio web.
 * Devuelve los pushTokens inválidos (410) para eliminarlos.
 */
export async function sendApplePushes(cfg: AppleConfig, pushTokens: string[]): Promise<{ invalid: string[]; failed: number }> {
  if (pushTokens.length === 0) return { invalid: [], failed: 0 };
  const client = http2.connect("https://api.push.apple.com", { cert: cfg.signerCert, key: cfg.signerKey, passphrase: cfg.signerKeyPassphrase });
  const invalid: string[] = [];
  let failed = 0;
  try {
    await Promise.all(
      pushTokens.map(
        (token) =>
          new Promise<void>((resolve) => {
            const req = client.request({ ":method": "POST", ":path": `/3/device/${token}`, "apns-topic": cfg.passTypeId, "apns-push-type": "background", "content-type": "application/json" });
            req.on("response", (headers) => {
              const status = Number(headers[":status"]);
              if (status === 410 || status === 400) invalid.push(token);
              else if (status !== 200) failed++;
            });
            req.on("error", () => {
              failed++;
              resolve();
            });
            req.on("close", () => resolve());
            req.end("{}");
          }),
      ),
    );
  } finally {
    client.close();
  }
  if (failed) logger.warn({ failed, total: pushTokens.length }, "apns.partial_failure");
  return { invalid, failed };
}
