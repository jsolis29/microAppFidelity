import { ipRateLimited } from "@/server/lib/rate-limit";
import { readStoredFile } from "@/server/storage";

/** Sirve imágenes públicas (logos, iconos, imágenes de programa). La clave se valida contra un patrón estricto. */
export async function GET(req: Request, ctx: RouteContext<"/api/files/[...key]">) {
  // Cacheado como inmutable, pero cada clave distinta llega al origen: un tope por IP evita abusar del almacenamiento.
  if (await ipRateLimited(req, "files", 300, 60)) return new Response(null, { status: 429 });
  const { key } = await ctx.params;
  const file = await readStoredFile(key.join("/"));
  if (!file) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable", // las claves cambian en cada subida
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
