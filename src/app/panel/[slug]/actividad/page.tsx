import { redirect } from "next/navigation";
import { AuditTable } from "@/components/audit/audit-table";
import { PageHeader, Pagination } from "@/components/ui/misc";
import { sp } from "@/components/ui/search-bar";
import { can } from "@/server/auth/rbac";
import { listAuditLogs } from "@/server/modules/platform/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Actividad" };

export default async function ActivityPage({ params, searchParams }: PageProps<"/panel/[slug]/actividad">) {
  const { slug } = await params;
  const s = await searchParams;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "audit:read", b.businessId)) redirect(`/panel/${slug}`);
  const data = await listAuditLogs(b.actor, { page: sp(s.page), pageSize: 50 }, { businessId: b.businessId });
  return (
    <>
      <PageHeader title="Actividad" description="Registro de auditoría de las operaciones del negocio." />
      <AuditTable items={data.items} />
      <Pagination page={data.page} pageCount={data.pageCount} basePath={`/panel/${slug}/actividad`} params={{}} />
    </>
  );
}
