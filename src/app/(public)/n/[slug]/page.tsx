import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { t } from "@/i18n";
import { getPublicBusinessBySlug } from "@/server/modules/businesses/service";
import { listPublicPrograms } from "@/server/modules/programs/service";
import { publicFileUrl } from "@/server/storage";

export async function generateMetadata({ params }: PageProps<"/n/[slug]">) {
  const b = await getPublicBusinessBySlug((await params).slug);
  return { title: b?.name ?? "Negocio" };
}

export default async function BusinessPublicPage({ params }: PageProps<"/n/[slug]">) {
  const { slug } = await params;
  const business = await getPublicBusinessBySlug(slug);
  if (!business) notFound();
  const programs = await listPublicPrograms(business.id);
  const logo = publicFileUrl(business.logoKey);

  return (
    <div className="min-h-dvh" style={{ background: `linear-gradient(180deg, ${business.primaryColor} 0 220px, #fafafa 220px)` }}>
      <main className="mx-auto max-w-md px-4 pb-12 pt-10">
        <div className="rounded-2xl bg-white p-6 text-center shadow-lg">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={`Logo de ${business.name}`} className="mx-auto size-20 rounded-xl object-contain" />
          ) : (
            <div className="mx-auto grid size-20 place-items-center rounded-xl text-3xl font-bold text-white" style={{ background: business.secondaryColor }}>
              {business.name.slice(0, 1)}
            </div>
          )}
          <h1 className="mt-4 text-2xl font-semibold">{business.name}</h1>
          <p className="text-sm text-muted-foreground">{t.enums.category[business.category]}</p>
          {business.description ? <p className="mt-3 text-sm">{business.description}</p> : null}
        </div>
        <h2 className="mb-3 mt-8 text-sm font-medium uppercase tracking-wide text-muted-foreground">Programas de fidelidad</h2>
        {programs.length === 0 ? (
          <EmptyState title="No hay programas activos" description="Vuelve pronto." />
        ) : (
          <ul className="grid gap-3">
            {programs.map((p) => (
              <li key={p.id} className="rounded-xl border bg-white p-4 shadow-xs">
                <div className="flex items-start gap-3">
                  <span className="text-3xl" aria-hidden>{p.stampIcon}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold">{p.name}</h3>
                    <p className="text-sm text-muted-foreground">{p.description ?? `Junta ${p.stampsRequired} sellos y obtén: ${p.rewardDescription}`}</p>
                  </div>
                </div>
                <Button asChild className="mt-4 w-full" size="lg" style={{ background: business.primaryColor }}>
                  <Link href={`/n/${business.slug}/p/${p.id}`}>Obtener mi tarjeta</Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
