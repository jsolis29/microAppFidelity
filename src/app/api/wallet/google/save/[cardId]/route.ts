import { AppError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { ipRateLimited } from "@/server/lib/rate-limit";
import { googleSaveUrlForCustomer } from "@/server/wallet/service";
import { getCustomerActor } from "@/server/web/session";

/** Redirige al enlace firmado "Guardar en Google Wallet" (solo tarjetas propias). */
export async function GET(req: Request, ctx: RouteContext<"/api/wallet/google/save/[cardId]">) {
  // Generar el enlace firmado es costoso (cripto): se topa por IP antes de la sesión y la firma.
  if (await ipRateLimited(req, "google-save", 60, 60)) return new Response(null, { status: 429 });
  const customer = await getCustomerActor();
  if (!customer) return Response.json({ error: "Debes abrir tus tarjetas primero." }, { status: 401 });
  const { cardId } = await ctx.params;
  try {
    const url = await googleSaveUrlForCustomer(customer, cardId);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
    logger.error({ err: e }, "google_pass.issue_failed");
    return Response.json({ error: "No se pudo generar el pase." }, { status: 500 });
  }
}
