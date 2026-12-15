import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { t } from "@/i18n";
import { textOn } from "@/lib/color";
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
  const bandText = textOn(business.primaryColor);

  return (
    <div className="min-h-dvh">
      <header style={{ background: business.primaryColor, color: bandText }}>
        <div className="mx-auto flex max-w-md items-center gap-4 px-5 pb-8 pt-10">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={`Logo de ${business.name}`} className="size-16 shrink-0 rounded-lg bg-surface object-contain p-1.5" />
          ) : (
            <div
              className="type-display grid size-16 shrink-0 place-items-center rounded-lg text-4xl"
              style={{ background: business.secondaryColor, color: textOn(business.secondaryColor) }}
            >
              {business.name.slice(0, 1)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="type-display break-words text-[2.125rem]">{business.name}</h1>
            <p className="mt-1 text-sm opacity-85">{t.enums.category[business.category]}</p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-md px-5 pb-12 pt-6">
        {business.description ? <p className="mb-8 leading-relaxed">{business.description}</p> : null}
        <h2 className="type-title mb-3 text-[1.3125rem]">{programs.length === 1 ? "Programa de sellos" : "Programas de sellos"}</h2>
        {programs.length === 0 ? (
          <EmptyState title="Este negocio no tiene programas activos" description="Cuando active uno, podrás obtener tu tarjeta desde aquí." />
        ) : (
          <ul className="grid gap-3">
            {programs.map((p) => (
              <li key={p.id} className="rounded-lg border border-border bg-surface p-4">
                <div className="flex items-start gap-3">
                  <span className="text-3xl leading-none" aria-hidden>{p.stampIcon}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="type-title text-xl">{p.name}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {p.description ?? `Junta ${p.stampsRequired} sellos y recibe: ${p.rewardDescription}.`}
                    </p>
                  </div>
                </div>
                <Button asChild className="mt-4 w-full" size="lg" style={{ background: business.primaryColor, color: bandText }}>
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
