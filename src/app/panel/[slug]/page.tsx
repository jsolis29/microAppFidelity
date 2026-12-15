import Link from "next/link";
import { CalendarDays, CreditCard, Gift, Repeat, Stamp, Users } from "lucide-react";
import { BarSeries, shortDay } from "@/components/charts/bar-series";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { formatDateTime, formatNumber, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { getDashboardStats } from "@/server/modules/reports/service";
import { agendaHref } from "@/server/modules/barbershop/agenda-week";
import { formatTimeOfDay, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { getAgendaTodaySummary } from "@/server/modules/barbershop/stats-service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Inicio" };

type AgendaToday = NonNullable<Awaited<ReturnType<typeof getAgendaTodaySummary>>>;

/** "Hoy en la agenda": solo si el módulo de citas está activo y el usuario puede ver la agenda. */
function AgendaTodayCard({ slug, summary }: { slug: string; summary: AgendaToday }) {
  const k = t.agendaStats;
  const c = summary.counts;
  const items = [
    { label: k.total, value: c.total },
    { label: k.pendingAll, value: c.pending + c.confirmed },
    { label: k.completed, value: c.completed },
    { label: k.cancelled, value: c.cancelled },
    { label: k.noShow, value: c.noShow },
  ];
  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <CalendarDays className="size-4" /> {k.todayCard}
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          {summary.myToday ? (
            <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
              <Link href={agendaHref(`/panel/${slug}/agenda`, { barberos: [summary.myToday.professionalId] })}>
                {k.myToday.replace("{n}", String(summary.myToday.count))}
              </Link>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
            <Link href={`/panel/${slug}/agenda/indicadores`}>{k.seeStats}</Link>
          </Button>
          <Button asChild size="sm" className="min-h-11 sm:min-h-8">
            <Link href={`/panel/${slug}/agenda`}>{k.openAgenda}</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid grid-cols-5 gap-2 text-center">
          {items.map((i) => (
            <div key={i.label} className="rounded-md bg-muted/50 p-2">
              <dt className="truncate text-[11px] text-muted-foreground sm:text-xs">{i.label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{formatNumber(i.value)}</dd>
            </div>
          ))}
        </dl>
        <div>
          <p className="mb-2 text-sm font-medium">{k.nextAppointments}</p>
          {summary.next.length === 0 ? (
            <p className="text-sm text-muted-foreground">{k.noNext}</p>
          ) : (
            <ul className="divide-y text-sm">
              {summary.next.map((a) => (
                <li key={a.id}>
                  <Link href={`/panel/${slug}/agenda/${a.id}`} className="flex items-center justify-between gap-3 py-2 hover:underline">
                    <span className="w-12 shrink-0 font-medium tabular-nums">{formatTimeOfDay(utcToZoned(a.startsAt, summary.timezone).minute)}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {a.customerName} · {a.serviceName}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {a.professionalName} · {t.enums.appointmentStatus[a.status]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default async function BusinessDashboard({ params }: PageProps<"/panel/[slug]">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const s = await getDashboardStats(b.actor, b.businessId);
  const agenda = await getAgendaTodaySummary(b.actor, b.businessId);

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
      {agenda ? <AgendaTodayCard slug={slug} summary={agenda} /> : null}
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
