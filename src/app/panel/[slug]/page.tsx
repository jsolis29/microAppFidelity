import Link from "next/link";
import { CreditCard, Gift, Repeat, Stamp, Users } from "lucide-react";
import { BarSeries, shortDay } from "@/components/charts/bar-series";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { formatDateTime, formatNumber, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { getDashboardStats } from "@/server/modules/reports/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Inicio" };

export default async function BusinessDashboard({ params }: PageProps<"/panel/[slug]">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const s = await getDashboardStats(b.actor, b.businessId);

  return (
    <>
      <PageHeader
        title={`Hola, ${b.actor.name.split(" ")[0]}`}
        description="Resumen de tu programa de fidelización."
        actions={
          can(b.actor, "stamp:create", b.businessId) ? (
            <Button asChild size="lg">
              <Link href={`/panel/${slug}/escanear`}>Escanear tarjeta</Link>
            </Button>
          ) : null
        }
      />
      <StatGrid className="lg:grid-cols-6">
        <StatCard label="Clientes" value={formatNumber(s.customers)} icon={<Users />} />
        <StatCard label="Tarjetas activas" value={formatNumber(s.activeCards)} icon={<CreditCard />} />
        <StatCard label="Sellos entregados" value={formatNumber(s.stamps)} icon={<Stamp />} />
        <StatCard label="Recompensas disponibles" value={formatNumber(s.rewardsAvailable)} icon={<Gift />} />
        <StatCard label="Recompensas canjeadas" value={formatNumber(s.rewardsRedeemed)} icon={<Gift />} />
        <StatCard label="Clientes recurrentes" value={formatNumber(s.recurringCustomers)} hint="2+ días de visita en 90 días" icon={<Repeat />} />
      </StatGrid>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Visitas registradas</CardTitle>
            <CardDescription>Sellos por día, últimos 30 días</CardDescription>
          </CardHeader>
          <CardContent>
            <BarSeries data={s.series.map((d) => ({ x: d.day, y: d.stamps }))} label="Sellos" formatX={shortDay} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Actividad reciente</CardTitle>
          </CardHeader>
          <CardContent>
            {s.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aún no hay sellos registrados.</p>
            ) : (
              <ul className="grid gap-3 text-sm">
                {s.recent.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/panel/${slug}/clientes/${r.card.profile.id}`} className="block truncate font-medium hover:underline">
                        {r.card.profile.displayName}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {t.enums.txType[r.type]} en {r.card.program.name}, por {r.performedBy?.name ?? "el sistema"}
                      </span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
