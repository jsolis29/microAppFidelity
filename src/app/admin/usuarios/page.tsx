import { StatusBadge } from "@/components/ui/badge";
import { ConfirmAction } from "@/components/ui/confirm";
import { PageHeader, Pagination } from "@/components/ui/misc";
import { SearchBar, sp } from "@/components/ui/search-bar";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime, formatNumber, t } from "@/i18n";
import { listUsers } from "@/server/modules/platform/service";
import { requireSuperAdmin } from "@/server/web/session";
import { resetUserAccessAction, setPlatformRoleAction, setUserStatusAction } from "../actions";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Usuarios" };

export default async function UsersPage({ searchParams }: PageProps<"/admin/usuarios">) {
  const actor = await requireSuperAdmin();
  const s = await searchParams;
  const filters = { q: sp(s.q), status: sp(s.status) };
  const data = await listUsers(actor, { ...filters, page: sp(s.page) });

  return (
    <>
      <PageHeader title="Usuarios" description={`${formatNumber(data.total)} usuarios del personal (los clientes no tienen cuenta con contraseña).`} />
      <SearchBar action="/admin/usuarios" q={filters.q} placeholder="Nombre o correo" filters={[{ name: "status", value: filters.status, label: "Estado", options: Object.entries(t.enums.userStatus).map(([value, label]) => ({ value, label })) }]} />
      <div className="rounded-lg border bg-white">
        <Table>
          <THead><tr><TH>Usuario</TH><TH className="hidden md:table-cell">Negocios</TH><TH>Estado</TH><TH className="hidden lg:table-cell">Último acceso</TH><TH className="text-right">Acciones</TH></tr></THead>
          <TBody>
            {data.items.map((u) => {
              const self = u.id === actor.userId;
              return (
                <TR key={u.id}>
                  <TD>
                    <div className="font-medium">{u.name} {u.platformRole === "SUPER_ADMIN" ? <span className="ml-1 rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">SUPER ADMIN</span> : null}</div>
                    <div className="text-xs text-muted-foreground"><Email value={u.email} /></div>
                  </TD>
                  <TD className="hidden md:table-cell text-xs">
                    {u.memberships.map((m) => <div key={m.id}>{m.business.name} · {t.enums.role[m.role]}</div>)}
                  </TD>
                  <TD><StatusBadge status={u.status} label={t.enums.userStatus[u.status]} /></TD>
                  <TD className="hidden lg:table-cell text-muted-foreground">{formatDateTime(u.lastLoginAt)}</TD>
                  <TD>
                    {self ? <span className="block text-right text-xs text-muted-foreground">Tú</span> : (
                      <div className="flex flex-wrap justify-end gap-1">
                        <ConfirmAction action={resetUserAccessAction.bind(null, u.id)} title="¿Restablecer acceso?" description="Se cierran sus sesiones y recibe un enlace para crear una nueva contraseña." confirmLabel="Restablecer" successMessage="Enlace enviado" variant="ghost">Restablecer acceso</ConfirmAction>
                        {u.status === "ACTIVE" ? (
                          <ConfirmAction action={setUserStatusAction.bind(null, u.id, "SUSPENDED")} title={`¿Suspender a ${u.name}?`} description="No podrá entrar en ningún negocio y se cierran sus sesiones." confirmLabel="Suspender" successMessage="Usuario suspendido" variant="ghost" danger>Suspender</ConfirmAction>
                        ) : (
                          <ConfirmAction action={setUserStatusAction.bind(null, u.id, "ACTIVE")} title={`¿Reactivar a ${u.name}?`} description="Podrá volver a entrar." confirmLabel="Reactivar" successMessage="Usuario reactivado" variant="ghost">Reactivar</ConfirmAction>
                        )}
                        <ConfirmAction
                          action={setPlatformRoleAction.bind(null, u.id, u.platformRole === "SUPER_ADMIN" ? "USER" : "SUPER_ADMIN")}
                          title={u.platformRole === "SUPER_ADMIN" ? "¿Quitar rol de super admin?" : "¿Hacer super admin?"}
                          description="El super admin administra toda la plataforma. Aplica el principio de mínimo privilegio."
                          confirmLabel="Confirmar"
                          successMessage="Rol actualizado"
                          variant="ghost"
                        >
                          {u.platformRole === "SUPER_ADMIN" ? "Quitar super admin" : "Hacer super admin"}
                        </ConfirmAction>
                      </div>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
      <Pagination page={data.page} pageCount={data.pageCount} basePath="/admin/usuarios" params={filters} />
    </>
  );
}
