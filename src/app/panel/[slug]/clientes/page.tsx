import Link from "next/link";
import { Users } from "lucide-react";
import { EmptyState, PageHeader, Pagination } from "@/components/ui/misc";
import { SearchBar, sp } from "@/components/ui/search-bar";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatNumber } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { listCustomers } from "@/server/modules/cards/service";
import { requireBusiness } from "@/server/web/session";
import { Email } from "@/components/ui/email";
import { NewCustomer } from "./new-customer";

export const metadata = { title: "Clientes" };

export default async function CustomersPage({ params, searchParams }: PageProps<"/panel/[slug]/clientes">) {
  const { slug } = await params;
  const s = await searchParams;
  const b = await requireBusiness(slug);
  const q = sp(s.q);
  const data = await listCustomers(b.actor, b.businessId, { q, page: sp(s.page), sort: sp(s.sort), pageSize: 10 });
  const base = `/panel/${slug}/clientes`;
  const canCreate = can(b.actor, "customer:update", b.businessId);

  return (
    <>
      <PageHeader title="Clientes" description={`${formatNumber(data.total)} clientes inscritos`} />
      <SearchBar
        action={base}
        q={q}
        placeholder="Cédula, nombre, correo, teléfono o código de tarjeta"
        trailing={canCreate ? <NewCustomer slug={slug} /> : null}
      />
      {data.items.length === 0 ? (
        <EmptyState icon={<Users />} title={q ? "Sin resultados" : "Aún no hay clientes"} description={q ? "Prueba con otro término." : "Comparte el QR de registro en tu local para que se inscriban."} />
      ) : (
        <Table framed>
          <THead>
            <tr>
              <TH>Nombre</TH>
              <TH className="hidden md:table-cell">Cédula</TH>
              <TH className="hidden lg:table-cell">Correo</TH>
              <TH className="hidden md:table-cell">Teléfono</TH>
              <TH className="hidden sm:table-cell">Tarjetas</TH>
              <TH className="hidden lg:table-cell">Última visita</TH>
              <TH className="hidden xl:table-cell">Creado</TH>
            </tr>
          </THead>
          <TBody>
            {data.items.map((p) => {
              const last = p.cards.map((c) => c.lastStampAt).filter(Boolean).sort().at(-1);
              return (
                <TR key={p.id}>
                  <TD>
                    <Link href={`${base}/${p.id}`} className="font-medium hover:underline">{p.displayName}</Link>
                    {/* En pantallas pequeñas, donde las columnas se ocultan, se muestran los datos bajo el nombre. */}
                    <div className="text-xs text-muted-foreground md:hidden">
                      {p.cedula ? <div>Cédula {p.cedula}</div> : null}
                      <div><Email value={p.customer.email} /></div>
                      {p.phone ? <div>{p.phone}</div> : null}
                    </div>
                  </TD>
                  <TD className="hidden md:table-cell text-muted-foreground">{p.cedula ?? "—"}</TD>
                  <TD className="hidden lg:table-cell text-muted-foreground"><Email value={p.customer.email} /></TD>
                  <TD className="hidden md:table-cell text-muted-foreground">{p.phone ?? "—"}</TD>
                  <TD className="hidden sm:table-cell">
                    {p.cards.length === 0 ? (
                      <span className="text-xs text-muted-foreground">—</span>
                    ) : (
                      p.cards.map((c) => (
                        <div key={c.id} className="text-xs">
                          {c.program.name}: <strong>{c.stampCount}</strong>/{c.program.stampsRequired}
                        </div>
                      ))
                    )}
                  </TD>
                  <TD className="hidden lg:table-cell text-muted-foreground">{formatDate(last ?? null)}</TD>
                  <TD className="hidden xl:table-cell text-muted-foreground">{formatDate(p.createdAt)}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <Pagination page={data.page} pageCount={data.pageCount} basePath={base} params={{ q }} />
    </>
  );
}
