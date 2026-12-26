import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/server/env";

/**
 * Cifrado de secretos guardados en la base (AES-256-GCM, clave MESSAGING_ENCRYPTION_KEY).
 * `context` (negocio y campo) se autentica: un valor copiado a otra fila o campo no se puede descifrar.
 */
const VERSION = "v1";

function key(): Buffer | null {
  const raw = env().MESSAGING_ENCRYPTION_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  return k.length === 32 ? k : null;
}

export function secretBoxReady(): boolean {
  return key() !== null;
}

export function sealSecret(plain: string, context: string): string {
  const k = key();
  if (!k) throw new Error("MESSAGING_ENCRYPTION_KEY ausente o inválida (32 bytes en base64)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv).setAAD(Buffer.from(context));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [VERSION, iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** null si falta la clave, cambió o el valor no es de este contexto. */
export function openSecret(sealed: string | null, context: string): string | null {
  const k = key();
  const [version, iv, tag, data] = sealed?.split(".") ?? [];
  if (!k || version !== VERSION || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    d.setAAD(Buffer.from(context)).setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
