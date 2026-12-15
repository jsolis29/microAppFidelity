import Link from "next/link";
import { CreditCard, Gift, Stamp, Store, Users } from "lucide-react";
import { BarSeries, shortMonth } from "@/components/charts/bar-series";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatNumber } from "@/i18n";
import { getPlatformStats } from "@/server/modules/platform/service";
import { requireSuperAdmin } from "@/server/web/session";

export const metadata = { title: "Super admin" };

export default async function AdminDashboard() {
  const actor = await requireSuperAdmin();
  const s = await getPlatformStats(actor);
  return (
    <>
      <PageHeader title="Plataforma" description="Estado global de SelloClub." />
      <StatGrid tone="dark" className="lg:grid-cols-4">
        <StatCard tone="dark" label="Negocios registrados" value={formatNumber(s.businesses.total)} icon={<Store />} hint={`${s.businesses.active} activos · ${s.businesses.suspended} suspendidos · ${s.businesses.archived} archivados`} />
        <StatCard tone="dark" label="Clientes" value={formatNumber(s.customers)} icon={<Users />} />
        <StatCard tone="dark" label="Tarjetas emitidas" value={formatNumber(s.cards)} icon={<CreditCard />} />
        <StatCard tone="dark" label="Sellos registrados" value={formatNumber(s.stamps)} icon={<Stamp />} hint={`${formatNumber(s.redeemed)} recompensas canjeadas`} />
      </StatGrid>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Nuevos negocios por mes</CardTitle><CardDescription>Últimos 12 meses</CardDescription></CardHeader>
          <CardContent><BarSeries data={s.growth.map((g) => ({ x: g.month, y: g.businesses }))} label="Negocios" formatX={shortMonth} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Nuevos clientes por mes</CardTitle><CardDescription>Últimos 12 meses</CardDescription></CardHeader>
          <CardContent><BarSeries data={s.growth.map((g) => ({ x: g.month, y: g.customers }))} label="Clientes" formatX={shortMonth} /></CardContent>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader><CardTitle>Actividad por negocio</CardTitle><CardDescription>Últimos 30 días · <Gift className="inline size-3" /> canjes</CardDescription></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Negocio</TH><TH className="text-right">Sellos</TH><TH className="text-right">Canjes</TH></tr></THead>
            <TBody>
              {s.topBusinesses.map((b) => (
                <TR key={b.id}>
                  <TD><Link href={`/admin/negocios/${b.id}`} className="font-medium hover:underline">{b.name}</Link></TD>
                  <TD className="text-right tabular-nums">{b.stamps}</TD>
                  <TD className="text-right tabular-nums">{b.redemptions}</TD>
                </TR>
              ))}
              {s.topBusinesses.length === 0 ? <TR><TD colSpan={3} className="text-muted-foreground">Sin actividad.</TD></TR> : null}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
