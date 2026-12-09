import Link from "next/link";
import { CreditCard } from "lucide-react";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState, PageHeader, Pagination } from "@/components/ui/misc";
import { SearchBar, sp } from "@/components/ui/search-bar";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatNumber, t } from "@/i18n";
import { listCards } from "@/server/modules/cards/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Tarjetas" };

export default async function CardsPage({ params, searchParams }: PageProps<"/panel/[slug]/tarjetas">) {
  const { slug } = await params;
  const s = await searchParams;
  const b = await requireBusiness(slug);
  const filters = { q: sp(s.q), status: sp(s.status), programId: sp(s.programId) };
  const data = await listCards(b.actor, b.businessId, { ...filters, page: sp(s.page) });
  const base = `/panel/${slug}/tarjetas`;

  return (
    <>
      <PageHeader title="Tarjetas" description={`${formatNumber(data.total)} tarjetas`} />
      <SearchBar
        action={base}
        q={filters.q}
        placeholder="Código o nombre del cliente"
        filters={[
          { name: "status", value: filters.status, label: "Estado", options: Object.entries(t.enums.cardStatus).map(([value, label]) => ({ value, label })) },
          { name: "programId", value: filters.programId, label: "Programa", options: data.programs.map((p) => ({ value: p.id, label: p.name })) },
        ]}
      />
      {data.items.length === 0 ? (
        <EmptyState icon={<CreditCard />} title="No hay tarjetas" />
      ) : (
        <div className="rounded-lg border bg-white">
          <Table>
            <THead>
              <tr><TH>Cliente</TH><TH>Programa</TH><TH>Progreso</TH><TH>Estado</TH><TH className="hidden md:table-cell">Emitida</TH></tr>
            </THead>
            <TBody>
              {data.items.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <Link href={`/panel/${slug}/clientes/${c.profile.id}`} className="font-medium hover:underline">{c.profile.displayName}</Link>
                    <div className="font-mono text-xs text-muted-foreground">{c.publicCode}</div>
                  </TD>
                  <TD>{c.program.stampIcon} {c.program.name}</TD>
                  <TD className="tabular-nums">
                    {c.stampCount}/{c.program.stampsRequired}
                    {c.rewards.length ? <span className="ml-2 text-xs text-success">🎁 disponible</span> : null}
                  </TD>
                  <TD><StatusBadge status={c.status} label={t.enums.cardStatus[c.status]} /></TD>
                  <TD className="hidden md:table-cell text-muted-foreground">{formatDate(c.issuedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      <Pagination page={data.page} pageCount={data.pageCount} basePath={base} params={filters} />
    </>
  );
}
