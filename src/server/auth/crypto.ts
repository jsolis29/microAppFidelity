import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Token aleatorio de 256 bits, apto para URL. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** SHA-256 hex. Los tokens tienen 256 bits de entropía: no requieren hash lento. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Código público de tarjeta: 20 caracteres Crockford base32 (100 bits), sin caracteres ambiguos. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function generateCardCode(): string {
  const bytes = randomBytes(20);
  let out = "";
  for (const b of bytes) out += ALPHABET[b & 31];
  return out;
}

export function normalizeCardCode(input: string): string | null {
  const code = input.trim().toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{20}$/.test(code) ? code : null;
}
