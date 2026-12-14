import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarCheck, CalendarDays, CalendarX, Clock, DoorOpen, Repeat, Users, Wallet } from "lucide-react";
import { BarSeries, shortDay } from "@/components/charts/bar-series";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Alert, PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatMoney, formatNumber, t } from "@/i18n";
import { AppError } from "@/server/lib/errors";
import { addDaysToDate, parseLocalDate } from "@/server/modules/barbershop/scheduling";
import { getAppointmentStats } from "@/server/modules/barbershop/stats-service";
import { MAX_STATS_RANGE_DAYS } from "@/server/modules/barbershop/stats";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Indicadores de citas" };

const k = t.agendaStats;

function pct(rate: number | null) {
  if (rate === null) return "—";
  return rate > 1 ? "> 100 %" : `${formatNumber(Math.round(rate * 100))} %`;
}

function asNotFound(e: unknown): never {
  if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
  throw e;
}

export default async function AgendaStatsPage({ params, searchParams }: PageProps<"/panel/[slug]/agenda/indicadores">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const param = (name: string) => (typeof sp[name] === "string" && parseLocalDate(sp[name]) ? sp[name] : undefined);
  const barbero = typeof sp.barbero === "string" && /^[0-9a-f-]{36}$/i.test(sp.barbero) ? sp.barbero : undefined;
  const query = { from: param("desde"), to: param("hasta"), professionalId: barbero };

  // Rango inválido (más de 92 días o invertido): se avisa y se muestra hoy.
  const loaded = await getAppointmentStats(b.actor, b.businessId, query)
    .then((stats) => ({ stats, problem: null as string | null }))
    .catch(async (e: unknown) => {
      if (!(e instanceof AppError && e.code === "VALIDATION")) asNotFound(e);
      return { stats: await getAppointmentStats(b.actor, b.businessId, { professionalId: barbero }).catch(asNotFound), problem: (e as AppError).message };
    });
  const { stats: s, problem } = loaded;

  const base = `/panel/${slug}/agenda/indicadores`;
  const preset = (days: number) => `${base}?desde=${addDaysToDate(s.today, 1 - days)}&hasta=${s.today}${barbero ? `&barbero=${barbero}` : ""}`;
  const money = (cents: number) => formatMoney(cents, s.currency);
  const c = s.counts;
  const showRevenue = s.estimatedRevenueCents !== undefined;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={k.title}
        description={k.description}
        actions={
          <Button asChild variant="outline">
            <Link href={`/panel/${slug}/agenda`}>
              <CalendarDays className="size-4" /> {t.agenda.title}
            </Link>
          </Button>
        }
      />

      {problem ? <Alert tone="warning">{problem}</Alert> : null}

      <Card>
        <CardContent className="grid gap-3 pt-6">
          <nav aria-label={k.title} className="flex w-fit rounded-md border bg-white p-0.5 text-sm">
            {[
              { label: k.today, days: 1 },
              { label: k.last7, days: 7 },
              { label: k.last30, days: 30 },
            ].map((p) => {
              const current = s.to === s.today && s.from === addDaysToDate(s.today, 1 - p.days);
              return (
                <Link
                  key={p.days}
                  href={preset(p.days)}
                  aria-current={current ? "true" : undefined}
                  className={current ? "rounded bg-primary px-3 py-1 text-primary-foreground" : "rounded px-3 py-1 hover:bg-muted"}
                >
                  {p.label}
                </Link>
              );
            })}
          </nav>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="kpi-desde">{k.from}</Label>
              <Input id="kpi-desde" type="date" name="desde" defaultValue={s.from} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="kpi-hasta">{k.to}</Label>
              <Input id="kpi-hasta" type="date" name="hasta" defaultValue={s.to} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="kpi-barbero">{k.professional}</Label>
              <Select id="kpi-barbero" name="barbero" defaultValue={barbero ?? ""}>
                <option value="">{t.agenda.allProfessionals}</option>
                {s.professionals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="outline">
              {k.apply}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{k.rangeHint.replace("{n}", String(MAX_STATS_RANGE_DAYS))}</p>
        </CardContent>
      </Card>

      <StatGrid className="grid-cols-2 lg:grid-cols-4">
        <StatCard label={k.total} value={formatNumber(c.total)} hint={k.totalHint} icon={<CalendarDays />} />
        <StatCard label={k.pending} value={formatNumber(c.pending)} hint={`${formatNumber(c.confirmed)} ${k.confirmed.toLowerCase()}`} icon={<Clock />} />
        <StatCard
          label={k.completed}
          value={formatNumber(c.completed)}
          hint={c.attendanceVoided ? k.voidedHint.replace("{n}", formatNumber(c.attendanceVoided)) : k.completedHint}
          icon={<CalendarCheck />}
        />
        <StatCard label={k.cancelled} value={formatNumber(c.cancelled)} icon={<CalendarX />} />
        <StatCard label={k.noShow} value={formatNumber(c.noShow)} hint={`${k.noShowRate}: ${pct(s.noShowRate)}`} icon={<CalendarX />} />
        <StatCard label={k.walkIns} value={formatNumber(c.walkIns)} icon={<DoorOpen />} />
        <StatCard
          label={k.visits}
          value={formatNumber(s.visits.total)}
          hint={k.visitsHint.replace("{c}", formatNumber(s.visits.customerDays)).replace("{g}", formatNumber(s.visits.anonymous))}
          icon={<Users />}
        />
        <StatCard
          label={k.recurring}
          value={s.visits.recurringCustomers === null ? "—" : formatNumber(s.visits.recurringCustomers)}
          hint={`${s.visits.recurringCustomers === null ? k.recurringShortRange : k.recurringHint} ${k.customers}: ${formatNumber(s.visits.customers)}.`}
          icon={<Repeat />}
        />
        <StatCard
          label={k.occupancy}
          value={pct(s.occupancy.rate)}
          hint={(s.occupancy.rate ?? 0) > 1 ? `${k.occupancyHint} ${k.occupancyOver}` : k.occupancyHint}
          icon={<Clock />}
        />
        {/* Ingresos: solo llegan si el usuario tiene report:read (OWNER, MANAGER). */}
        {s.estimatedRevenueCents !== undefined ? (
          <StatCard label={k.revenue} value={money(s.estimatedRevenueCents)} hint={k.revenueHint} icon={<Wallet />} />
        ) : null}
      </StatGrid>
      <p className="-mt-3 text-xs text-muted-foreground">
        {k.noShowRateHint}
        {barbero ? ` ${k.visitsByProfessionalHint}` : ""}
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{k.byDay}</CardTitle>
          </CardHeader>
          <CardContent>
            <BarSeries data={s.series.map((d) => ({ x: d.day, y: d.completed }))} label={k.completed} formatX={shortDay} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{k.byProfessional}</CardTitle>
            <CardDescription>{k.occupancyHint}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <THead>
                <tr>
                  <TH>{k.professional}</TH>
                  <TH className="text-right">{k.completed}</TH>
                  <TH className="hidden text-right sm:table-cell">{k.bookedMinutes}</TH>
                  <TH className="hidden text-right sm:table-cell">{k.availableMinutes}</TH>
                  <TH className="text-right">{k.occupancy}</TH>
                </tr>
              </THead>
              <TBody>
                {s.byProfessional.map((p) => (
                  <TR key={p.id}>
                    <TD>{p.name}</TD>
                    <TD className="text-right tabular-nums">{formatNumber(p.completed)}</TD>
                    <TD className="hidden text-right tabular-nums sm:table-cell">{formatNumber(p.bookedMinutes)}</TD>
                    <TD className="hidden text-right tabular-nums sm:table-cell">{formatNumber(p.availableMinutes)}</TD>
                    <TD className="text-right tabular-nums">{p.availableMinutes ? pct(p.occupancy) : k.noShift}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{k.topServices}</CardTitle>
            {showRevenue ? <CardDescription>{k.revenueHint}</CardDescription> : null}
          </CardHeader>
          <CardContent className="p-0">
            {s.topServices.length === 0 ? (
              <p className="px-6 pb-6 text-sm text-muted-foreground">{k.noData}</p>
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH>{k.service}</TH>
                    <TH className="text-right">{k.completed}</TH>
                    {showRevenue ? <TH className="text-right">{k.revenue}</TH> : null}
                  </tr>
                </THead>
                <TBody>
                  {s.topServices.map((x) => (
                    <TR key={x.serviceId}>
                      <TD>{x.name}</TD>
                      <TD className="text-right tabular-nums">{formatNumber(x.completed)}</TD>
                      {x.revenueCents !== undefined ? <TD className="text-right tabular-nums">{money(x.revenueCents)}</TD> : null}
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
