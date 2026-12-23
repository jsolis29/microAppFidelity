import { notFound } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { AppError } from "@/server/lib/errors";
import { getWebsiteForPanel } from "@/server/modules/website/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Sitio web" };

const w = t.website;
const linkClass = "inline-flex min-h-11 items-center break-all font-medium underline underline-offset-4";

/** El negocio ve su sitio (dominio y vista previa). El contenido lo edita el super admin. */
export default async function WebsitePage({ params }: PageProps<"/panel/[slug]/sitio-web">) {
  const { slug } = await params;
  const ctx = await requireBusiness(slug);
  const site = await getWebsiteForPanel(ctx.actor, ctx.businessId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  });

  return (
    <>
      <PageHeader title={t.nav.website} description={w.panelDescription} />
      <Card>
        <CardContent className="grid gap-5 pt-6 text-sm">
          <div>
            <p className="type-eyebrow mb-1">{w.panelDomain}</p>
            {site.domainUrl ? (
              <a href={site.domainUrl} target="_blank" rel="noopener" className={`${linkClass} text-lg`}>{site.domain}</a>
            ) : (
              <p className="text-muted-foreground">{w.panelNoDomain}</p>
            )}
          </div>
          <div>
            <p className="type-eyebrow mb-1">{w.panelPreview}</p>
            <a href={site.previewUrl} target="_blank" rel="noopener" className={linkClass}>{site.previewUrl}</a>
          </div>
          <p className="text-muted-foreground">{w.panelEditNote}</p>
        </CardContent>
      </Card>
    </>
  );
}
