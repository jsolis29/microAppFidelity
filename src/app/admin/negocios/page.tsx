import Link from "next/link";
import { Plus, Store } from "lucide-react";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pagination } from "@/components/ui/misc";
import { SearchBar, sp } from "@/components/ui/search-bar";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatNumber, t } from "@/i18n";
import { listBusinesses } from "@/server/modules/businesses/service";
import { requireSuperAdmin } from "@/server/web/session";

export const metadata = { title: "Negocios" };

export default async function BusinessesPage({ searchParams }: PageProps<"/admin/negocios">) {
  const actor = await requireSuperAdmin();
  const s = await searchParams;
  const filters = { q: sp(s.q), status: sp(s.status), category: sp(s.category), sort: sp(s.sort) };
  const data = await listBusinesses(actor, { ...filters, page: sp(s.page) });

  return (
    <>
      <PageHeader
        title="Negocios"
        description={`${formatNumber(data.total)} negocios`}
        actions={<Button asChild><Link href="/admin/negocios/nuevo"><Plus /> Crear negocio</Link></Button>}
      />
      <SearchBar
        action="/admin/negocios"
        q={filters.q}
        placeholder="Nombre, slug o correo"
        filters={[
          { name: "status", value: filters.status, label: "Estado", options: Object.entries(t.enums.businessStatus).map(([value, label]) => ({ value, label })) },
          { name: "category", value: filters.category, label: "Categoría", options: Object.entries(t.enums.category).map(([value, label]) => ({ value, label })) },
        ]}
      />
      {data.items.length === 0 ? (
        <EmptyState icon={<Store />} title="No hay negocios" action={<Button asChild><Link href="/admin/negocios/nuevo">Crear negocio</Link></Button>} />
      ) : (
        <div className="rounded-lg border bg-white">
          <Table>
            <THead><tr><TH>Negocio</TH><TH className="hidden md:table-cell">Propietario</TH><TH className="hidden sm:table-cell text-right">Clientes</TH><TH>Estado</TH><TH className="hidden lg:table-cell">Creado</TH></tr></THead>
            <TBody>
              {data.items.map((b) => (
                <TR key={b.id}>
                  <TD>
                    <Link href={`/admin/negocios/${b.id}`} className="font-medium hover:underline">{b.name}</Link>
                    <div className="text-xs text-muted-foreground">/{b.slug} · {t.enums.category[b.category]}</div>
                  </TD>
                  <TD className="hidden md:table-cell">{b.memberships[0]?.user.name ?? <span className="text-muted-foreground">Invitación pendiente</span>}</TD>
                  <TD className="hidden sm:table-cell text-right tabular-nums">{b._count.customerProfiles}</TD>
                  <TD><StatusBadge status={b.status} label={t.enums.businessStatus[b.status]} /></TD>
                  <TD className="hidden lg:table-cell text-muted-foreground">{formatDate(b.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      <Pagination page={data.page} pageCount={data.pageCount} basePath="/admin/negocios" params={filters} />
    </>
  );
}
