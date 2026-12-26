/**
 * Cliente de WhatsApp Cloud API (Meta). Sin estado: recibe las credenciales del negocio en cada llamada y nunca las
 * registra. FALTA verificarlo contra una cuenta real de Meta (ver docs/WHATSAPP.md).
 */
import { classifyMetaError, type FailureReason } from "./domain";

const GRAPH = "https://graph.facebook.com/v27.0";
const TIMEOUT_MS = 10_000;

export interface MetaCredentials {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
}

export class WhatsappApiError extends Error {
  constructor(
    readonly reason: FailureReason,
    readonly retryable: boolean,
    /** El problema es de la cuenta, no del destinatario. */
    readonly account: boolean,
    readonly code: number | null = null,
  ) {
    super(`WhatsApp: ${reason}${code === null ? "" : ` (${code})`}`);
  }
}

/** Errores en los que la petición no llegó a salir: se puede reintentar sin riesgo de duplicar. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);

async function call(accessToken: string, method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  let json: Record<string, unknown> | null;
  try {
    res = await fetch(`${GRAPH}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code ?? "";
    if (method === "GET" || NOT_SENT.has(code)) throw new WhatsappApiError("UNAVAILABLE", true, false);
    // Pudo haberse enviado: reintentar podría escribirle dos veces al cliente.
    throw new WhatsappApiError("UNKNOWN_RESULT", false, false);
  }
  if (!res.ok || !json || json.error) {
    const raw = (json?.error as { code?: unknown } | undefined)?.code;
    const code = typeof raw === "number" ? raw : null;
    const c = classifyMetaError(code, res.status);
    throw new WhatsappApiError(c.reason, c.retryable, c.account, code);
  }
  return json;
}

export interface CloudApi {
  sendTemplate(c: MetaCredentials, msg: { toE164: string; name: string; language: string; params: readonly string[] }): Promise<{ id: string }>;
  phoneInfo(c: MetaCredentials): Promise<{ displayPhone: string | null; verifiedName: string | null }>;
  subscribe(c: MetaCredentials): Promise<void>;
  listTemplates(c: MetaCredentials): Promise<{ name: string; language: string; status: string }[]>;
  createTemplate(c: MetaCredentials, tpl: { name: string; language: string; body: string; example: readonly string[] }): Promise<{ status: string }>;
}

const str = (v: unknown) => (typeof v === "string" ? v : null);

export const cloudApi: CloudApi = {
  async sendTemplate(c, msg) {
    const r = await call(c.accessToken, "POST", `${c.phoneNumberId}/messages`, {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: msg.toE164.replace(/^\+/, ""),
      type: "template",
      template: {
        name: msg.name,
        language: { code: msg.language },
        components: [{ type: "body", parameters: msg.params.map((text) => ({ type: "text", text })) }],
      },
    });
    const id = str((r.messages as { id?: unknown }[] | undefined)?.[0]?.id);
    if (!id) throw new WhatsappApiError("UNKNOWN_RESULT", false, false);
    return { id };
  },

  async phoneInfo(c) {
    const r = await call(c.accessToken, "GET", `${c.phoneNumberId}?fields=display_phone_number,verified_name`);
    return { displayPhone: str(r.display_phone_number), verifiedName: str(r.verified_name) };
  },

  async subscribe(c) {
    await call(c.accessToken, "POST", `${c.wabaId}/subscribed_apps`);
  },

  async listTemplates(c) {
    const out: { name: string; language: string; status: string }[] = [];
    let after = "";
    for (let page = 0; page < 10; page++) {
      const r = await call(c.accessToken, "GET", `${c.wabaId}/message_templates?fields=name,status,language&limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      for (const x of (r.data as Record<string, unknown>[] | undefined) ?? []) out.push({ name: str(x.name) ?? "", language: str(x.language) ?? "", status: str(x.status) ?? "" });
      const paging = r.paging as { next?: unknown; cursors?: { after?: unknown } } | undefined;
      after = paging?.next ? (str(paging.cursors?.after) ?? "") : "";
      if (!after) break;
    }
    return out;
  },

  async createTemplate(c, tpl) {
    const r = await call(c.accessToken, "POST", `${c.wabaId}/message_templates`, {
      name: tpl.name,
      language: tpl.language,
      category: "UTILITY",
      parameter_format: "positional",
      components: [{ type: "BODY", text: tpl.body, example: { body_text: [tpl.example] } }],
    });
    return { status: str(r.status) ?? "PENDING" };
  },
};
