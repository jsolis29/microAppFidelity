import Link from "next/link";
import { notFound } from "next/navigation";
import { BadgePercent, PhoneOff, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { listPromotions } from "@/server/modules/promotions/service";
import { requireBusiness } from "@/server/web/session";
import { periodLabel, PromotionStatusBadge } from "./promotion-ui";

export const metadata = { title: "Promociones" };

const s = t.promotions;

export default async function PromotionsPage({ params }: PageProps<"/panel/[slug]/promociones">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const data = await listPromotions(b.actor, b.businessId).catch((e) => {
    // Sin permiso de lectura (empleado) o de otro negocio: la sección no existe para él.
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  });
  const canManage = can(b.actor, "promotion:manage", b.businessId);
  const base = `/panel/${slug}/promociones`;

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title={s.title}
        description={s.description}
        actions={
          canManage ? (
            <Button asChild size="lg">
              <Link href={`${base}/nueva`}>
                <Plus className="size-4" aria-hidden /> {s.newPromotion}
              </Link>
            </Button>
          ) : null
        }
      />
      <nav aria-label={t.segments.title} className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="lg">
          <Link href={`${base}/segmentos`}>
            <Users className="size-4" aria-hidden /> {t.segments.link}
          </Link>
        </Button>
        {can(b.actor, "consent:read", b.businessId) ? (
          <Button asChild variant="outline" size="lg">
            <Link href={`${base}/no-contactar`}>
              <PhoneOff className="size-4" aria-hidden /> {t.exclusions.link}
            </Link>
          </Button>
        ) : null}
      </nav>
      {!canManage ? <Alert>{s.readOnly}</Alert> : null}
      {data.items.length === 0 ? (
        <EmptyState
          icon={<BadgePercent aria-hidden />}
          title={s.empty}
          description={s.emptyHint}
          action={
            canManage ? (
              <Button asChild size="lg">
                <Link href={`${base}/nueva`}>
                  <Plus className="size-4" aria-hidden /> {s.newPromotion}
                </Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <ul className="grid gap-3">
          {data.items.map((p) => (
            <li key={p.id}>
              {/* Toda la tarjeta es el destino del enlace (enlace estirado): objetivo táctil amplio en el celular. */}
              <Card className="relative transition-colors hover:bg-muted/50">
                <CardContent className="grid gap-1 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <Link href={`${base}/${p.id}`} className="font-medium after:absolute after:inset-0 after:content-[''] hover:underline">
                      {p.name}
                    </Link>
                    <PromotionStatusBadge status={p.effectiveStatus} />
                  </div>
                  <p className="text-sm">{p.benefitLabel}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.templates[p.template].title} · {periodLabel(p.startDate, p.endDate)}
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
