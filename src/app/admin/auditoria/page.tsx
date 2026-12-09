import { AuditTable } from "@/components/audit/audit-table";
import { PageHeader, Pagination } from "@/components/ui/misc";
import { SearchBar, sp } from "@/components/ui/search-bar";
import { listAuditLogs } from "@/server/modules/platform/service";
import { requireSuperAdmin } from "@/server/web/session";

export const metadata = { title: "Auditoría" };

export default async function AuditPage({ searchParams }: PageProps<"/admin/auditoria">) {
  const actor = await requireSuperAdmin();
  const s = await searchParams;
  const filters = { action: sp(s.q), businessId: sp(s.businessId) };
  const data = await listAuditLogs(actor, { ...filters, page: sp(s.page), pageSize: 50 });
  return (
    <>
      <PageHeader title="Auditoría" description="Acciones administrativas y operaciones críticas de toda la plataforma." />
      <SearchBar action="/admin/auditoria" q={filters.action} placeholder="Prefijo de acción: business., stamp., reward., user., staff." />
      <AuditTable items={data.items} showBusiness />
      <Pagination page={data.page} pageCount={data.pageCount} basePath="/admin/auditoria" params={{ q: filters.action, businessId: filters.businessId }} />
    </>
  );
}
