import { env } from "@/server/env";
import { clientIp, ipKey } from "@/server/lib/client-ip";
import { logger } from "@/server/lib/logger";
import { hitRateLimit } from "@/server/lib/rate-limit";
import { appleLatestPass, appleRegisterDevice, appleUnregisterDevice, appleUpdatedSerials } from "@/server/wallet/service";

/**
 * Servicio web de PassKit (Apple). webServiceURL = {APP_URL}/api/wallet/apple
 *   POST   /v1/devices/{device}/registrations/{passTypeId}/{serial}   registrar dispositivo
 *   DELETE /v1/devices/{device}/registrations/{passTypeId}/{serial}   eliminar registro
 *   GET    /v1/devices/{device}/registrations/{passTypeId}?passesUpdatedSince=…
 *   GET    /v1/passes/{passTypeId}/{serial}                           último pase
 *   POST   /v1/log                                                     registros del dispositivo
 * Autenticación: "Authorization: ApplePass <authenticationToken>" (verificado con HMAC).
 */
type Ctx = RouteContext<"/api/wallet/apple/v1/[...path]">;
const empty = (status: number) => new Response(null, { status });

async function limited(req: Request) {
  const ip = ipKey(clientIp(req.headers.get("x-forwarded-for"), env().TRUSTED_PROXY_HOPS));
  return !(await hitRateLimit(`apple-ws:${ip}`, 300, 60));
}

export async function GET(req: Request, ctx: Ctx) {
  if (await limited(req)) return empty(429);
  const p = (await ctx.params).path;
  if (p[0] === "devices" && p[2] === "registrations" && p.length === 4) {
    const r = await appleUpdatedSerials(p[3]!, p[1]!, new URL(req.url).searchParams.get("passesUpdatedSince"));
    return r ? Response.json(r) : empty(204);
  }
  if (p[0] === "passes" && p.length === 3) {
    const r = await appleLatestPass(p[1]!, p[2]!, req.headers.get("authorization"), req.headers.get("if-modified-since"));
    if (r.status !== 200) return empty(r.status);
    return new Response(new Uint8Array(r.body), {
      headers: { "Content-Type": "application/vnd.apple.pkpass", "Last-Modified": r.lastModified.toUTCString(), "Cache-Control": "no-store" },
    });
  }
  return empty(404);
}

export async function POST(req: Request, ctx: Ctx) {
  if (await limited(req)) return empty(429);
  const p = (await ctx.params).path;
  if (p[0] === "log" && p.length === 1) {
    const body = (await req.json().catch(() => null)) as { logs?: unknown } | null;
    const logs = Array.isArray(body?.logs) ? body.logs.slice(0, 20).map((l) => String(l).slice(0, 500)) : [];
    if (logs.length) logger.warn({ logs }, "apple_wallet.device_log");
    return empty(200);
  }
  if (p[0] === "devices" && p[2] === "registrations" && p.length === 5) {
    const body = (await req.json().catch(() => null)) as { pushToken?: unknown } | null;
    return empty(await appleRegisterDevice(p[3]!, p[4]!, p[1]!, body?.pushToken, req.headers.get("authorization")));
  }
  return empty(404);
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (await limited(req)) return empty(429);
  const p = (await ctx.params).path;
  if (p[0] === "devices" && p[2] === "registrations" && p.length === 5) {
    return empty(await appleUnregisterDevice(p[3]!, p[4]!, p[1]!, req.headers.get("authorization")));
  }
  return empty(404);
}
