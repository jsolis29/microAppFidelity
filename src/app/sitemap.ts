import type { MetadataRoute } from "next";

// Páginas públicas de la plataforma. Los sitios públicos de cada negocio tendrán su propio sitemap por dominio en
// otro PR; aquí solo van las de MiClubCR.
// Dinámico: lee APP_URL en tiempo de ejecución (no lo hornea en el build, donde puede no estar).
export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/legal/terminos`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/legal/privacidad`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ];
}
