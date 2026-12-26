import { openSecret } from "@/server/lib/secret-box";
import type { MetaCredentials } from "./cloud-api";

export const secretContext = (businessId: string, field: "access_token" | "app_secret") => `whatsapp:${businessId}:${field}`;

/** null si falta algún dato o no se puede descifrar. */
export function metaCredentials(a: { businessId: string; wabaId: string | null; phoneNumberId: string | null; accessTokenEnc: string | null }): MetaCredentials | null {
  const accessToken = openSecret(a.accessTokenEnc, secretContext(a.businessId, "access_token"));
  return a.wabaId && a.phoneNumberId && accessToken ? { wabaId: a.wabaId, phoneNumberId: a.phoneNumberId, accessToken } : null;
}
