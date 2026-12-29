import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { hostFromHeader, isPlatformHost } from "@/server/modules/website/domain";
import { getSiteIconSource } from "@/server/modules/website/service";
import { buildSitemap } from "@/server/modules/website/seo";

// Dinámico: depende del host (plataforma o dominio propio de un negocio) y lee APP_URL en runtime.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const h = await headers();
  const host = hostFromHeader(h.get("x-forwarded-host") ?? h.get("host"));
  const siteActive = host && !isPlatformHost(host, process.env.APP_URL, process.env.PLATFORM_HOSTS) ? !!(await getSiteIconSource(host)) : false;
  return buildSitemap(host, process.env.APP_URL, process.env.PLATFORM_HOSTS, siteActive);
}
