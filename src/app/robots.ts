import type { MetadataRoute } from "next";

// Se sirve en /robots.txt del dominio de la plataforma (p. ej. miclubcr.com). El proxy no reescribe este host, así
// que aquí responde la plataforma. Los dominios propios de los negocios llevarán su propio robots en otro PR.
// Dinámico: lee APP_URL en tiempo de ejecución (no lo hornea en el build, donde puede no estar).
export const dynamic = "force-dynamic";

const APP_URL = () => process.env.APP_URL ?? "http://localhost:3000";

export default function robots(): MetadataRoute.Robots {
  const base = APP_URL();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Áreas privadas o transaccionales: no aportan a la búsqueda y a veces llevan datos o tokens.
      disallow: ["/panel/", "/admin/", "/cuenta", "/mis-tarjetas", "/entrar", "/recuperar", "/invitacion/", "/agendar/", "/t/", "/n/", "/api/"],
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
