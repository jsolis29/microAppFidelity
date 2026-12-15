import Link from "next/link";
import { Plus, Stamp } from "lucide-react";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { formatNumber, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { listPrograms } from "@/server/modules/programs/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Programas" };

export default async function ProgramsPage({ params }: PageProps<"/panel/[slug]/programas">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const programs = await listPrograms(b.actor, b.businessId);
  const canManage = can(b.actor, "program:manage", b.businessId);

  return (
    <>
      <PageHeader
        title="Programas de fidelización"
        description="Define cuántos sellos se necesitan y qué recompensa obtienen tus clientes."
        actions={canManage ? (
          <Button asChild>
            <Link href={`/panel/${slug}/programas/nuevo`}><Plus /> Nuevo programa</Link>
          </Button>
        ) : null}
      />
      {programs.length === 0 ? (
        <EmptyState
          icon={<Stamp />}
          title="Aún no tienes programas"
          description="Crea tu primer programa, por ejemplo: “Compra 9 cafés y el décimo es gratis”."
          action={canManage ? <Button asChild><Link href={`/panel/${slug}/programas/nuevo`}>Crear programa</Link></Button> : null}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {programs.map((p) => (
            <Link key={p.id} href={`/panel/${slug}/programas/${p.id}`} className="rounded-lg border border-border bg-surface p-5 transition-colors hover:border-input hover:bg-muted/40">
              <div className="flex items-start justify-between gap-2">
                <span className="text-3xl" aria-hidden>{p.stampIcon}</span>
                <StatusBadge status={p.status} label={t.enums.programStatus[p.status]} />
              </div>
              <h2 className="type-title mt-3 text-xl">{p.name}</h2>
              <p className="text-sm text-muted-foreground">{p.stampsRequired} sellos → {p.rewardDescription}</p>
              <div className="mt-4 flex gap-4 text-xs text-muted-foreground">
                <span><strong className="text-foreground">{formatNumber(p._count.cards)}</strong> tarjetas</span>
                <span><strong className="text-foreground">{formatNumber(p.redeemedCount)}</strong> canjes</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
