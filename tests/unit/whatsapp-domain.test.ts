import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/server/env";
import { openSecret, sealSecret, secretBoxReady } from "@/server/lib/secret-box";
import { cloudApi } from "@/server/modules/whatsapp/cloud-api";
import { classifyMetaError, parseWebhook, renderTemplate, retryDelayMs, SAMPLE_PARAMS, TEMPLATES, templateParams, validSignature } from "@/server/modules/whatsapp/domain";

const now = new Date("2027-01-01T00:00:00Z");

describe("plantillas", () => {
  it("cumplen las reglas de Meta: sin variables al inicio o al final, seguidas y con un ejemplo por variable", () => {
    for (const tpl of Object.values(TEMPLATES)) {
      expect(tpl.name).toMatch(/^[a-z0-9_]{1,512}$/);
      expect(tpl.body.length).toBeLessThanOrEqual(1024);
      expect(tpl.body).not.toMatch(/^\s*\{\{|\}\}\s*$/);
      const used = [...tpl.body.matchAll(/\{\{(\d)\}\}/g)].map((m) => Number(m[1]));
      expect(used).toEqual(SAMPLE_PARAMS.map((_, i) => i + 1));
    }
  });
  it("los valores salen en hora local, sin saltos de línea y nunca vacíos", () => {
    const p = templateParams({ customerName: "", businessName: "Sirius\nSpa", serviceName: "Facial", professionalName: " ", startsAt: new Date("2027-01-07T16:00:00Z"), timezone: "America/Costa_Rica" });
    expect(p).toEqual(["cliente", "Sirius Spa", "Facial", "nuestro equipo", "jueves 7 de enero", "10:00"]);
    expect(renderTemplate("CONFIRMATION", p)).toContain("tu cita en Sirius Spa está confirmada");
    expect(renderTemplate("REMINDER", p)).not.toContain("{{");
  });
});

describe("errores de Meta", () => {
  it("reintenta solo lo temporal y avisa cuando el problema es de la cuenta", () => {
    expect(classifyMetaError(130429, 400)).toEqual({ reason: "RATE_LIMIT", retryable: true, account: false });
    expect(classifyMetaError(null, 503)).toMatchObject({ reason: "UNAVAILABLE", retryable: true });
    expect(classifyMetaError(190, 401)).toEqual({ reason: "AUTH", retryable: false, account: true });
    expect(classifyMetaError(131026, 400)).toEqual({ reason: "NOT_ON_WHATSAPP", retryable: false, account: false });
    expect(classifyMetaError(99999, 400)).toMatchObject({ reason: "OTHER", retryable: false });
    expect([1, 2, 3].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000]);
  });
});

describe("webhook", () => {
  it("valida la firma del cuerpo exacto", () => {
    const sig = `sha256=${createHmac("sha256", "clave").update('{"a":"ñ"}').digest("hex")}`;
    expect(validSignature('{"a":"ñ"}', sig, "clave")).toBe(true);
    expect(validSignature('{"a":"n"}', sig, "clave")).toBe(false);
    expect(validSignature('{"a":"ñ"}', sig, "otra")).toBe(false);
    expect(validSignature('{"a":"ñ"}', null, "clave")).toBe(false);
  });
  it("lee estados y plantillas, e ignora lo desconocido o malformado", () => {
    const value = { metadata: { phone_number_id: "111" }, statuses: [{ id: "w1", status: "failed", timestamp: "1751142888", errors: [{ code: 131026 }] }, { id: "w2", status: "played" }, null], messages: [{ text: { body: "hola" } }] };
    const r = parseWebhook({ entry: [{ id: "9", changes: [{ field: "messages", value }, { field: "message_template_status_update", value: { event: "APPROVED", message_template_name: "x", message_template_language: "es" } }] }] }, now);
    expect(r.statuses).toEqual([{ phoneNumberId: "111", id: "w1", status: "FAILED", at: new Date(1751142888000), errorCode: 131026 }]);
    expect(r.templates).toEqual([{ wabaId: "9", name: "x", language: "es", event: "APPROVED" }]);
    for (const bad of [null, [], "x", { entry: "x" }, { entry: [{ changes: [null] }] }]) expect(parseWebhook(bad, now)).toEqual({ statuses: [], templates: [] });
  });
});

describe("cifrado de credenciales", () => {
  const set = (v?: string) => {
    vi.stubEnv("MESSAGING_ENCRYPTION_KEY", v);
    resetEnvCache();
  };
  beforeEach(() => set(randomBytes(32).toString("base64")));
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });
  it("solo se abre con la misma clave, negocio y campo, y sin alteraciones", () => {
    const sealed = sealSecret("token-secreto", "a:token");
    expect(sealed).not.toContain("token-secreto");
    expect(sealSecret("token-secreto", "a:token")).not.toBe(sealed);
    expect(openSecret(sealed, "a:token")).toBe("token-secreto");
    expect(openSecret(sealed, "b:token")).toBeNull();
    expect(openSecret(`${sealed.slice(0, -2)}AA`, "a:token")).toBeNull();
    set(randomBytes(32).toString("base64"));
    expect(openSecret(sealed, "a:token")).toBeNull();
  });
  it("sin clave, o con una de otro tamaño, no cifra", () => {
    set("corta");
    expect(secretBoxReady()).toBe(false);
    expect(() => sealSecret("x", "a")).toThrow();
  });
});

describe("cliente de Cloud API", () => {
  const creds = { wabaId: "222", phoneNumberId: "111", accessToken: "tok" };
  const msg = { toE164: "+50688881234", name: "tpl", language: "es", params: ["Ana"] };
  afterEach(() => vi.unstubAllGlobals());
  const respond = (status: number, body: unknown) => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", f);
    return f;
  };
  it("envía la plantilla con el formato de Meta", async () => {
    const f = respond(200, { messages: [{ id: "wamid.1" }] });
    expect(await cloudApi.sendTemplate(creds, msg)).toEqual({ id: "wamid.1" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://graph.facebook.com/v27.0/111/messages");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok" });
    expect(JSON.parse(init.body as string)).toMatchObject({ messaging_product: "whatsapp", to: "50688881234", type: "template", template: { name: "tpl", language: { code: "es" }, components: [{ type: "body", parameters: [{ type: "text", text: "Ana" }] }] } });
  });
  it("clasifica el error y no incluye el token", async () => {
    respond(401, { error: { code: 190, message: "tok expired" } });
    const e = await cloudApi.sendTemplate(creds, msg).catch((x: Error) => x);
    expect(e).toMatchObject({ reason: "AUTH", code: 190, retryable: false });
    expect((e as Error).message).not.toContain("tok");
  });
  it("si se corta después de enviar no se reintenta; si no hubo conexión, sí", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("t", "TimeoutError"))));
    await expect(cloudApi.sendTemplate(creds, msg)).rejects.toMatchObject({ reason: "UNKNOWN_RESULT", retryable: false });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("f", { cause: { code: "ENOTFOUND" } }))));
    await expect(cloudApi.sendTemplate(creds, msg)).rejects.toMatchObject({ reason: "UNAVAILABLE", retryable: true });
  });
});
