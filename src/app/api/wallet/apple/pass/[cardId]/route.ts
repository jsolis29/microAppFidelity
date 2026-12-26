import { AppError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { ipRateLimited } from "@/server/lib/rate-limit";
import { issueApplePassForCustomer } from "@/server/wallet/service";
import { getCustomerActor } from "@/server/web/session";

/** Descarga del .pkpass para el cliente autenticado (solo sus propias tarjetas). */
export async function GET(req: Request, ctx: RouteContext<"/api/wallet/apple/pass/[cardId]">) {
  // Firmar un pase es costoso (cripto): se topa por IP antes de la sesión y la firma.
  if (await ipRateLimited(req, "apple-pass", 60, 60)) return new Response(null, { status: 429 });
  const customer = await getCustomerActor();
  if (!customer) return Response.json({ error: "Debes abrir tus tarjetas primero." }, { status: 401 });
  const { cardId } = await ctx.params;
  try {
    const body = await issueApplePassForCustomer(customer, cardId);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.apple.pkpass",
        "Content-Disposition": 'attachment; filename="miclubcr.pkpass"',
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
    logger.error({ err: e }, "apple_pass.issue_failed");
    return Response.json({ error: "No se pudo generar el pase." }, { status: 500 });
  }
}
