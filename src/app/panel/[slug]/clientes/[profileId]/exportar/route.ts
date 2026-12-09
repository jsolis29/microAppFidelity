import { AppError } from "@/server/lib/errors";
import { exportCustomerData } from "@/server/modules/cards/service";
import { requestContext, requireBusiness } from "@/server/web/session";

/** Exportación de datos del cliente (derecho de acceso). Requiere permiso customer:privacy. */
export async function GET(_req: Request, ctx: RouteContext<"/panel/[slug]/clientes/[profileId]/exportar">) {
  const { slug, profileId } = await ctx.params;
  const b = await requireBusiness(slug);
  try {
    const data = await exportCustomerData(b.actor, b.businessId, profileId, await requestContext());
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="cliente-${profileId}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
