/**
 * robots.txt y sitemap.xml dependen del host: en el dominio de la plataforma (MiClubCR) sirven las páginas públicas
 * de MiClubCR; en el dominio propio de un negocio sirven su sitio. Reglas puras (sin E/S) para poder probarlas; las
 * rutas src/app/robots.ts y src/app/sitemap.ts solo leen el host y consultan si el sitio está activo.
 */
import type { MetadataRoute } from "next";
import { isPlatformHost } from "./domain";

// Áreas privadas o transaccionales de la plataforma: fuera del índice.
const PLATFORM_DISALLOW = ["/panel/", "/admin/", "/cuenta", "/mis-tarjetas", "/entrar", "/recuperar", "/invitacion/", "/agendar/", "/t/", "/n/", "/api/"];

const LOCALHOST = "http://localhost:3000";

export function buildRobots(host: string, appUrl: string | undefined, extraHosts: string | undefined, siteActive: boolean): MetadataRoute.Robots {
  if (host && !isPlatformHost(host, appUrl, extraHosts)) {
    const base = `https://${host}`;
    // Sitio del negocio activo: indexable. Dominio apuntado aquí sin sitio: nada que indexar.
    return siteActive
      ? { rules: { userAgent: "*", allow: "/" }, sitemap: `${base}/sitemap.xml`, host: base }
      : { rules: { userAgent: "*", disallow: "/" } };
  }
  const base = appUrl ?? LOCALHOST;
  return { rules: { userAgent: "*", allow: "/", disallow: PLATFORM_DISALLOW }, sitemap: `${base}/sitemap.xml`, host: base };
}

export function buildSitemap(host: string, appUrl: string | undefined, extraHosts: string | undefined, siteActive: boolean, now: Date = new Date()): MetadataRoute.Sitemap {
  if (host && !isPlatformHost(host, appUrl, extraHosts)) {
    if (!siteActive) return [];
    return [{ url: `https://${host}/`, lastModified: now, changeFrequency: "weekly", priority: 1 }];
  }
  const base = appUrl ?? LOCALHOST;
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/legal/terminos`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/legal/privacidad`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ];
}
