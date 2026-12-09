import { JWT } from "google-auth-library";
import jwt from "jsonwebtoken";
import { env } from "@/server/env";
import { errors } from "@/server/lib/errors";
import { readableOn, stampRow, stampsText, statusLine, type PassSource } from "./pass-content";

/**
 * Google Wallet (Loyalty): una LoyaltyClass por programa y un LoyaltyObject por tarjeta.
 * El enlace "Guardar" es un JWT firmado (RS256) con la cuenta de servicio; las actualizaciones
 * usan la API REST con OAuth2. La clave privada nunca sale del servidor.
 */
export interface GoogleConfig {
  issuerId: string;
  clientEmail: string;
  privateKey: string;
  appUrl: string;
}

const API = "https://walletobjects.googleapis.com/walletobjects/v1";

export function googleConfig(): GoogleConfig | null {
  const e = env();
  if (!e.GOOGLE_WALLET_ISSUER_ID || !e.GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64) return null;
  try {
    const sa = JSON.parse(Buffer.from(e.GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64, "base64").toString("utf8")) as { client_email?: string; private_key?: string };
    if (!sa.client_email || !sa.private_key) return null;
    return { issuerId: e.GOOGLE_WALLET_ISSUER_ID, clientEmail: sa.client_email, privateKey: sa.private_key, appUrl: e.APP_URL };
  } catch {
    return null;
  }
}

export function requireGoogleConfig(): GoogleConfig {
  const cfg = googleConfig();
  if (!cfg) throw errors.notConfigured("Google Wallet");
  return cfg;
}

const clean = (id: string) => id.replace(/-/g, "");
export const googleClassId = (cfg: Pick<GoogleConfig, "issuerId">, programId: string) => `${cfg.issuerId}.program_${clean(programId)}`;
export const googleObjectId = (cfg: Pick<GoogleConfig, "issuerId">, externalId: string) => `${cfg.issuerId}.${externalId}`;

/** Imágenes: Google exige URLs HTTPS públicas (no sirven en localhost). */
function imageUri(cfg: GoogleConfig, key: string | null) {
  return key && cfg.appUrl.startsWith("https://") ? { sourceUri: { uri: `${cfg.appUrl}/api/files/${key}` } } : undefined;
}

export const DEFAULT_LOGO_PATH = "/api/brand/wallet-logo";

export function buildLoyaltyClass(cfg: GoogleConfig, s: PassSource, images: { logoKey: string | null; iconKey: string | null }) {
  // programLogo es obligatorio para Google: si el negocio no subió imagen, se usa el logo genérico.
  const logo =
    imageUri(cfg, images.iconKey ?? images.logoKey) ??
    (cfg.appUrl.startsWith("https://") ? { sourceUri: { uri: `${cfg.appUrl}${DEFAULT_LOGO_PATH}` } } : undefined);
  return {
    id: googleClassId(cfg, s.program.id),
    issuerName: s.business.name.slice(0, 20),
    programName: s.program.name,
    ...(logo ? { programLogo: { ...logo, contentDescription: { defaultValue: { language: "es", value: s.business.name } } } } : {}),
    hexBackgroundColor: s.business.primaryColor,
    reviewStatus: "UNDER_REVIEW",
    multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
    localizedIssuerName: { defaultValue: { language: "es", value: s.business.name } },
  };
}

export function buildLoyaltyObject(cfg: GoogleConfig, externalId: string, s: PassSource) {
  return {
    id: googleObjectId(cfg, externalId),
    classId: googleClassId(cfg, s.program.id),
    state: s.card.status === "ACTIVE" || s.card.status === "COMPLETED" ? "ACTIVE" : s.card.status === "EXPIRED" ? "EXPIRED" : "INACTIVE",
    accountId: s.card.publicCode,
    accountName: s.customerName,
    loyaltyPoints: { label: "Sellos", balance: { string: stampsText(s) } },
    secondaryLoyaltyPoints: { label: "Recompensa", balance: { string: s.rewardAvailable ? "¡Disponible!" : s.program.rewardDescription } },
    barcode: { type: "QR_CODE", value: s.card.publicCode, alternateText: s.card.publicCode.match(/.{1,5}/g)?.join(" ") },
    hexBackgroundColor: s.business.primaryColor,
    textModulesData: [
      { id: "row", header: statusLine(s), body: stampRow(s) },
      { id: "how", header: "Cómo funciona", body: `Al juntar ${s.program.stampsRequired} sellos obtienes: ${s.program.rewardDescription}.` },
    ],
    _foreground: readableOn(s.business.primaryColor), // no se envía (ver toApi)
  };
}

const toApi = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")));

/** URL "Guardar en Google Wallet": el JWT incluye clase y objeto (se crean al guardar). */
export function buildSaveUrl(cfg: GoogleConfig, loyaltyClass: Record<string, unknown>, loyaltyObject: Record<string, unknown>): string {
  const token = jwt.sign(
    {
      iss: cfg.clientEmail,
      aud: "google",
      typ: "savetowallet",
      origins: [cfg.appUrl],
      payload: { loyaltyClasses: [loyaltyClass], loyaltyObjects: [toApi(loyaltyObject)] },
    },
    cfg.privateKey,
    { algorithm: "RS256" },
  );
  return `https://pay.google.com/gp/v/save/${token}`;
}

let client: JWT | undefined;
function authClient(cfg: GoogleConfig) {
  client ??= new JWT({ email: cfg.clientEmail, key: cfg.privateKey, scopes: ["https://www.googleapis.com/auth/wallet_object.issuer"] });
  return client;
}

export class GoogleApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
  /** 429/5xx son temporales (reintentar); 4xx restantes son permanentes. */
  get retryable() {
    return this.status === 429 || this.status >= 500;
  }
}

async function call(cfg: GoogleConfig, method: "GET" | "POST" | "PATCH" | "PUT", path: string, body?: unknown) {
  const res = await authClient(cfg).fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    validateStatus: () => true,
  } as never);
  const status = (res as { status: number }).status;
  if (status >= 400) throw new GoogleApiError(status, `Google Wallet API ${method} ${path.split("/")[1]} → ${status}`);
  return (res as { data: unknown }).data;
}

/** Sincroniza clase (marca) y objeto (progreso). Si el cliente aún no guardó el pase (404), no hay nada que actualizar. */
export async function syncGoogleObject(cfg: GoogleConfig, externalId: string, s: PassSource, images: { logoKey: string | null; iconKey: string | null }): Promise<"updated" | "not_saved"> {
  const cls = buildLoyaltyClass(cfg, s, images);
  try {
    await call(cfg, "PUT", `/loyaltyClass/${encodeURIComponent(cls.id)}`, cls);
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 404) await call(cfg, "POST", "/loyaltyClass", cls);
    else throw e;
  }
  const obj = toApi(buildLoyaltyObject(cfg, externalId, s));
  try {
    await call(cfg, "PUT", `/loyaltyObject/${encodeURIComponent(String(obj.id))}`, obj);
    return "updated";
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 404) return "not_saved";
    throw e;
  }
}
