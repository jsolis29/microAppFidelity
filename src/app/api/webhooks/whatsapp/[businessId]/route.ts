import { ipRateLimited } from "@/server/lib/rate-limit";
import { receiveWebhook, verifyWebhook } from "@/server/modules/whatsapp/webhook";

export const dynamic = "force-dynamic";

/** Meta envía como máximo 3 MB por aviso. */
const MAX_BYTES = 3 * 1024 * 1024;

/**
 * Tope por IP, alto a propósito: los avisos legítimos de Meta llegan en ráfagas desde su propio rango de IPs, así que
 * el límite solo corta un bombardeo desde una sola conexión antes de la consulta y el descifrado del App Secret.
 */
const limited = (req: Request) => ipRateLimited(req, "wa-hook", 600, 60);

type Params = { params: Promise<{ businessId: string }> };

export async function GET(req: Request, { params }: Params) {
  if (await limited(req)) return new Response(null, { status: 429 });
  const challenge = await verifyWebhook((await params).businessId, new URL(req.url).searchParams);
  if (challenge === null) return new Response(null, { status: 403 });
  return new Response(challenge, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: Params) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return new Response(null, { status: 413 });
  if (await limited(req)) return new Response(null, { status: 429 });
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return new Response(null, { status: 413 });
  const ok = await receiveWebhook((await params).businessId, raw, req.headers.get("x-hub-signature-256"));
  return new Response(null, { status: ok ? 200 : 401 });
}
