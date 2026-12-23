import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { TEMPLATES } from "@/landing/registry";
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
  return {
    title: { absolute: s.content.heroTitle && s.content.heroTitle !== s.business.name ? `${s.business.name} · ${s.content.heroTitle}` : s.business.name },
    description: s.content.heroSubtitle ?? s.business.description ?? undefined,
    robots: s.isPreview ? { index: false, follow: false } : undefined,
    ...(s.domain && !s.isPreview ? { alternates: { canonical: `https://${s.domain}` } } : {}),
  };
}

export default async function SitePage({ params }: PageProps<"/sitio/[site]">) {
  const site = await loadSite((await params).site);
  if (!site) notFound();
  const Template = TEMPLATES[site.template];
  return <Template site={site} logoUrl={publicFileUrl(site.business.logoKey)} />;
}
