import Link from "next/link";
import { CalendarCheck, CalendarDays, ChartColumn, CreditCard, Gift, Repeat, ScanLine, Stamp, Users } from "lucide-react";
import { BarSeries, shortDay } from "@/components/charts/bar-series";
import { StatusText } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GroupedList, PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { formatDate, formatDateTime, formatNumber, t } from "@/i18n";
import { cn } from "@/lib/utils";
import { can } from "@/server/auth/rbac";
import { getDashboardStats } from "@/server/modules/reports/service";
import { agendaHref } from "@/server/modules/barbershop/agenda-week";
import { formatTimeOfDay, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { getAgendaTodaySummary } from "@/server/modules/barbershop/stats-service";
import { requireBusiness } from "@/server/web/session";
import { STATUS_TONE } from "./agenda/status-tone";

export const metadata = { title: "Inicio" };

type AgendaToday = NonNullable<Awaited<ReturnType<typeof getAgendaTodaySummary>>>;

type QuickAction = { href: string; label: string; icon: React.ReactNode; accent?: boolean };

/** Accesos rápidos en mosaico (mín. 76px de alto); "Escanear" en latón. "Abrir agenda" va junto a "Próximas citas". */
function QuickActions({ items }: { items: QuickAction[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-6">
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2.5 sm:max-w-2xl">
        {items.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              className={cn(
                "flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-lg px-2 py-3 text-center text-[13px] font-semibold transition-colors [&_svg]:size-[22px]",
                i.accent ? "bg-accent text-accent-foreground hover:bg-brass-hover" : "border border-border bg-surface text-foreground hover:bg-muted",
              )}
            >
              {i.icon}
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Hoy en la agenda": solo si el módulo de citas está activo y el usuario puede ver la agenda. */
function AgendaToday({ slug, summary }: { slug: string; summary: AgendaToday }) {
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
    <section aria-labelledby="agenda-today" className="mb-6 grid gap-3">
      <h2 id="agenda-today" className="type-title flex items-center gap-2 text-[1.3125rem]">
        <CalendarDays aria-hidden className="size-5 text-brass" /> {k.todayCard}
      </h2>
      <dl className="grid grid-cols-5 divide-x divide-divider overflow-hidden rounded-lg border border-border bg-surface text-center">
        {items.map((i) => (
          <div key={i.label} className="flex flex-col-reverse gap-0.5 px-1 py-3">
            <dt className="truncate text-[11px] text-muted-foreground sm:text-xs">{i.label}</dt>
            <dd className="type-display text-2xl leading-none">{formatNumber(i.value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <h3 className="type-title text-lg">{k.nextAppointments}</h3>
        <Link href={`/panel/${slug}/agenda`} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-[3px]">
          {k.openAgenda}
        </Link>
      </div>
      {summary.next.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted-foreground">{k.noNext}</p>
      ) : (
        <GroupedList>
          {summary.next.map((a) => (
            <li key={a.id}>
              <Link href={`/panel/${slug}/agenda/${a.id}`} className="flex min-h-11 items-center gap-3 p-3.5 transition-colors hover:bg-muted">
                <span className="type-title w-[54px] shrink-0 text-[17px] tabular-nums">{formatTimeOfDay(utcToZoned(a.startsAt, summary.timezone).minute)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{a.customerName}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    {a.serviceName} · {a.professionalName}
                  </span>
                </span>
                <StatusText tone={STATUS_TONE[a.status]} className="shrink-0">
                  {t.enums.appointmentStatus[a.status]}
                </StatusText>
              </Link>
            </li>
          ))}
        </GroupedList>
      )}
    </section>
  );
}

export default async function BusinessDashboard({ params }: PageProps<"/panel/[slug]">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const s = await getDashboardStats(b.actor, b.businessId);
  const agenda = await getAgendaTodaySummary(b.actor, b.businessId);
  const k = t.agendaStats;

  const quick: QuickAction[] = [];
  if (can(b.actor, "stamp:create", b.businessId)) quick.push({ href: `/panel/${slug}/escanear`, label: "Escanear tarjeta", icon: <ScanLine aria-hidden />, accent: true });
  if (agenda) {
    if (agenda.myToday) {
      quick.push({
        href: agendaHref(`/panel/${slug}/agenda`, { vista: "dia", barberos: [agenda.myToday.professionalId] }),
        label: k.myToday.replace("{n}", String(agenda.myToday.count)),
        icon: <CalendarCheck aria-hidden />,
      });
    }
    quick.push({ href: `/panel/${slug}/agenda/indicadores`, label: k.seeStats, icon: <ChartColumn aria-hidden /> });
  }
  // La fecha va solo cuando se conoce la zona del negocio (la da el resumen de la agenda).
  const eyebrow = agenda ? formatDate(`${agenda.today}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" }, "UTC") : b.businessName;

  return (
    <>
      <PageHeader eyebrow={eyebrow} title={`Hola, ${b.actor.name.split(" ")[0]}`} description="Resumen de tu programa de fidelización." />
      <StatGrid tone="dark" className="mb-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard tone="dark" label="Clientes" value={formatNumber(s.customers)} icon={<Users />} />
        <StatCard tone="dark" label="Tarjetas activas" value={formatNumber(s.activeCards)} icon={<CreditCard />} />
        <StatCard tone="dark" label="Sellos entregados" value={formatNumber(s.stamps)} icon={<Stamp />} highlight />
        <StatCard tone="dark" label="Recompensas disponibles" value={formatNumber(s.rewardsAvailable)} icon={<Gift />} />
        <StatCard tone="dark" label="Recompensas canjeadas" value={formatNumber(s.rewardsRedeemed)} icon={<Gift />} />
        <StatCard tone="dark" label="Clientes recurrentes" value={formatNumber(s.recurringCustomers)} hint="2+ días de visita en 90 días" icon={<Repeat />} />
      </StatGrid>
      <QuickActions items={quick} />
      {agenda ? <AgendaToday slug={slug} summary={agenda} /> : null}
      <div className="grid gap-6 lg:grid-cols-3">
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
              <ul className="divide-y divide-divider text-sm">
                {s.recent.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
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
