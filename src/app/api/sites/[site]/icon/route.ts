import { logger } from "@/server/lib/logger";
import { ipRateLimited } from "@/server/lib/rate-limit";
import { monogramSvg } from "@/server/modules/website/domain";
import { renderSiteIcon } from "@/server/modules/website/icon";
import { getSiteIconSource } from "@/server/modules/website/service";
import { readStoredFile } from "@/server/storage";

/**
 * Ícono (favicon) del sitio web de un negocio, por dominio o slug: su ícono o su logo en un cuadrado o, sin
 * ninguno, un monograma.
 * `?apple=1` da el de la pantalla de inicio de iPhone (PNG con fondo blanco; sin logo no hay). Público: es la misma
 * imagen que ya muestra el sitio. El proxy reescribe aquí el /favicon.ico de un dominio propio.
 */
const HEADERS = {
  // La URL de la página lleva ?v=<clave del logo>; el /favicon.ico no, así que se refresca cada hora.
  "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
} as const;

export async function GET(req: Request, ctx: RouteContext<"/api/sites/[site]/icon">) {
  // El favicon se sirve por CDN, pero variando la query (?v=, ?apple=1) se puede saltar la caché y forzar el render
  // con sharp en el origen. Un tope por IP evita agotar CPU desde una sola conexión.
  if (await ipRateLimited(req, "site-icon", 120, 60)) return new Response(null, { status: 429 });
  const { site } = await ctx.params;
  const apple = new URL(req.url).searchParams.get("apple") === "1";
  const source = await getSiteIconSource(site);
  if (!source) return new Response("No encontrado", { status: 404 });

  const logo = source.imageKey ? await readStoredFile(source.imageKey) : null;
  if (logo) {
    try {
      const png = await renderSiteIcon(logo, { apple });
      return new Response(new Uint8Array(png), { headers: { ...HEADERS, "Content-Type": "image/png" } });
    } catch (e) {
      logger.warn({ error: e instanceof Error ? e.message : String(e) }, "site_icon.render_failed");
    }
  }
  if (apple) return new Response("No encontrado", { status: 404 });
  return new Response(monogramSvg(source.name, source.primaryColor), { headers: { ...HEADERS, "Content-Type": "image/svg+xml" } });
}
