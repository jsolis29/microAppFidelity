import Link from "next/link";
import { redirect } from "next/navigation";
import { BarSeries, shortDay } from "@/components/charts/bar-series";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime, formatNumber } from "@/i18n";
import { cn } from "@/lib/utils";
import { can } from "@/server/auth/rbac";
import { getReports } from "@/server/modules/reports/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Reportes" };
const RANGES = [7, 30, 90, 365] as const;

export default async function ReportsPage({ params, searchParams }: PageProps<"/panel/[slug]/reportes">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "report:read", b.businessId)) redirect(`/panel/${slug}`);
  const daysParam = Number((await searchParams).dias);
  const days = (RANGES as readonly number[]).includes(daysParam) ? daysParam : 30;
  const r = await getReports(b.actor, b.businessId, { days });
  const unit = days > 90 ? "semana" : "día";

  return (
    <>
      <PageHeader
        title="Reportes"
        actions={
          <nav aria-label="Rango de fechas" className="flex rounded-md border bg-white p-0.5 text-sm">
            {RANGES.map((d) => (
              <Link key={d} href={`?dias=${d}`} aria-current={d === days ? "true" : undefined} className={cn("rounded px-3 py-1", d === days ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                {d === 365 ? "1 año" : `${d} días`}
              </Link>
            ))}
          </nav>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Sellos" value={formatNumber(r.byPeriod.reduce((a, p) => a + p.stamps, 0))} />
        <StatCard label="Recompensas canjeadas" value={formatNumber(r.byPeriod.reduce((a, p) => a + p.redemptions, 0))} />
        <StatCard label="Tarjetas completadas" value={formatNumber(r.completedCards)} />
        <StatCard label="Clientes recurrentes" value={formatNumber(r.recurringCustomers)} hint={`${formatNumber(r.newCustomers)} clientes nuevos`} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Sellos por {unit}</CardTitle></CardHeader>
          <CardContent><BarSeries data={r.byPeriod.map((p) => ({ x: p.period, y: p.stamps }))} label="Sellos" formatX={shortDay} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recompensas canjeadas por {unit}</CardTitle></CardHeader>
          <CardContent><BarSeries data={r.byPeriod.map((p) => ({ x: p.period, y: p.redemptions }))} label="Canjes" formatX={shortDay} /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Programas más utilizados</CardTitle>
            <CardDescription>En el período seleccionado</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <THead><tr><TH>Programa</TH><TH className="text-right">Tarjetas</TH><TH className="text-right">Sellos</TH><TH className="text-right">Canjes</TH></tr></THead>
              <TBody>
                {r.programs.map((p) => (
                  <TR key={p.id}><TD>{p.name}</TD><TD className="text-right tabular-nums">{p.cards}</TD><TD className="text-right tabular-nums">{p.stamps}</TD><TD className="text-right tabular-nums">{p.redemptions}</TD></TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Actividad de empleados</CardTitle>
            <CardDescription>En el período seleccionado</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <THead><tr><TH>Persona</TH><TH className="text-right">Sellos</TH><TH className="text-right">Canjes</TH><TH className="hidden sm:table-cell">Última actividad</TH></tr></THead>
              <TBody>
                {r.employees.map((e) => (
                  <TR key={e.user_id}><TD>{e.name}</TD><TD className="text-right tabular-nums">{e.stamps}</TD><TD className="text-right tabular-nums">{e.redemptions}</TD><TD className="hidden sm:table-cell text-muted-foreground">{formatDateTime(e.last_activity)}</TD></TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
