import type { Metadata } from "next";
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
  return {
    title: { absolute: s.content.heroTitle && s.content.heroTitle !== s.business.name ? `${s.business.name} · ${s.content.heroTitle}` : s.business.name },
    description: s.content.heroSubtitle ?? s.business.description ?? undefined,
    robots: s.isPreview ? { index: false, follow: false } : undefined,
    ...(s.domain && !s.isPreview ? { alternates: { canonical: `https://${s.domain}` } } : {}),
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
  return <Template site={site} logoUrl={publicFileUrl(site.business.logoKey)} />;
}
