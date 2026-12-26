import { safeEqual } from "@/server/auth/crypto";
import { processWhatsappBatch } from "@/server/modules/whatsapp/dispatch";

export const dynamic = "force-dynamic";

/** Confirmaciones y recordatorios por WhatsApp. Un cron externo llama cada minuto con "Authorization: Bearer <CRON_SECRET>". */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response(null, { status: 401 });
  return Response.json(await processWhatsappBatch(), { headers: { "Cache-Control": "no-store" } });
}
