import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { TEMPLATES } from "@/landing/registry";
import { siteIconImageKey, siteIconPath } from "@/server/modules/website/domain";
import { getPublicSite } from "@/server/modules/website/service";
import { publicFileUrl } from "@/server/storage";

/**
 * Sitio web de un negocio. `site` es su dominio propio (lo pone src/proxy.ts al reescribir la visita) o su slug
 * (vista previa en el dominio de la plataforma, fuera de buscadores).
 */
const loadSite = cache((site: string) => getPublicSite(site));

export async function generateMetadata({ params }: PageProps<"/sitio/[site]">): Promise<Metadata> {
  const s = await loadSite((await params).site);
  if (!s) return { title: "Sitio no encontrado" };
  const image = siteIconImageKey(s.business);
  const title = s.content.heroTitle && s.content.heroTitle !== s.business.name ? `${s.business.name} · ${s.content.heroTitle}` : s.business.name;
  const description = s.content.heroSubtitle ?? s.business.description ?? undefined;
  // En el dominio propio (no en la vista previa) el sitio es indexable: canonical, Open Graph y Twitter del negocio.
  const canonicalUrl = s.domain && !s.isPreview ? `https://${s.domain}` : undefined;
  return {
    title: { absolute: title },
    description,
    // Sobrescribe los valores de la plataforma: el sitio es del negocio, no de MiClubCR.
    applicationName: s.business.name,
    authors: [{ name: s.business.name }],
    creator: s.business.name,
    publisher: s.business.name,
    robots: s.isPreview ? { index: false, follow: false } : undefined,
    ...(canonicalUrl
      ? {
          alternates: { canonical: canonicalUrl },
          openGraph: {
            type: "website",
            siteName: s.business.name,
            locale: "es_CR",
            url: canonicalUrl,
            title,
            ...(description ? { description } : {}),
            images: [{ url: `${canonicalUrl}/opengraph-image`, width: 1200, height: 630, alt: s.business.name }],
          },
          twitter: { card: "summary_large_image", title, ...(description ? { description } : {}) },
        }
      : {}),
    // El ícono del negocio en lugar del de la plataforma: su ícono o su logo o, sin ninguno, su inicial.
    icons: {
      icon: [{ url: siteIconPath(s.business.slug, { version: image }), type: image ? "image/png" : "image/svg+xml" }],
      apple: image ? [{ url: siteIconPath(s.business.slug, { apple: true, version: image }), sizes: "180x180" }] : [],
    },
  };
}

export default async function SitePage({ params }: PageProps<"/sitio/[site]">) {
  const site = await loadSite((await params).site);
  if (!site) notFound();
  const Template = TEMPLATES[site.template];
  const logoUrl = publicFileUrl(site.business.logoKey);
  // Datos estructurados del negocio (solo en el dominio propio indexable, no en la vista previa).
  const url = !site.isPreview && site.domain ? `https://${site.domain}` : null;
  const jsonLd = url
    ? {
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        "@id": url,
        name: site.business.name,
        url,
        ...(site.business.description ? { description: site.business.description } : {}),
        ...(logoUrl ? { logo: logoUrl, image: logoUrl } : {}),
        ...(site.business.phone ? { telephone: site.business.phone } : {}),
        ...(site.business.address ? { address: site.business.address } : {}),
      }
    : null;
  // El nonce de la CSP (src/proxy.ts) permite este <script> de datos estructurados.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      {jsonLd ? <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} /> : null}
      <Template site={site} logoUrl={logoUrl} />
    </>
  );
}
