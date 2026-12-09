import { safeEqual } from "@/server/auth/crypto";
import { purgeRateLimitBuckets } from "@/server/lib/rate-limit";
import { processWalletSyncBatch } from "@/server/wallet/service";

export const dynamic = "force-dynamic";

/**
 * Alternativa serverless al worker: un cron externo llama cada minuto con
 * "Authorization: Bearer <CRON_SECRET>". Sin CRON_SECRET configurado, el endpoint está deshabilitado.
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response(null, { status: 401 });
  const result = await processWalletSyncBatch(50);
  await purgeRateLimitBuckets();
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
