import { redirect } from "next/navigation";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime, t } from "@/i18n";
import { assignableRoles, can, isSuperAdmin, membershipFor } from "@/server/auth/rbac";
import { listStaff } from "@/server/modules/staff/service";
import { requireBusiness } from "@/server/web/session";
import { revokeInvitationAction, revokeMemberAction } from "../actions";
import { InviteForm, RoleSelect } from "./team-forms";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Equipo" };

export default async function TeamPage({ params }: PageProps<"/panel/[slug]/equipo">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "staff:manage", b.businessId)) redirect(`/panel/${slug}`);
  const { members, invitations } = await listStaff(b.actor, b.businessId);
  const myRole = isSuperAdmin(b.actor) ? "SUPER_ADMIN" : (membershipFor(b.actor, b.businessId)?.role ?? "EMPLOYEE");
  const roles = assignableRoles(myRole);

  return (
    <div className="grid gap-6">
      <PageHeader title="Equipo" description="Invita empleados y define qué pueden hacer." />
      <Card>
        <CardHeader><CardTitle>Invitar</CardTitle></CardHeader>
        <CardContent>
          <InviteForm slug={slug} roles={roles.map((r) => ({ value: r, label: t.enums.role[r] }))} />
          <p className="mt-3 text-xs text-muted-foreground">
            Empleado: escanea, sella y canjea. Administrador: además gestiona programas, clientes, equipo y reportes.
          </p>
        </CardContent>
      </Card>
      <div className="rounded-lg border bg-white">
        <Table>
          <THead>
            <tr><TH>Persona</TH><TH>Rol</TH><TH>Estado</TH><TH className="hidden md:table-cell">Último acceso</TH><TH /></tr>
          </THead>
          <TBody>
            {members.map((m) => {
              const manageable = m.role !== "OWNER" && m.userId !== b.actor.userId && roles.includes(m.role);
              return (
                <TR key={m.id}>
                  <TD>
                    <div className="font-medium">{m.user.name}</div>
                    <div className="text-xs text-muted-foreground"><Email value={m.user.email} /></div>
                  </TD>
                  <TD>{manageable && m.status === "ACTIVE" ? <RoleSelect slug={slug} membershipId={m.id} role={m.role} roles={roles.map((r) => ({ value: r, label: t.enums.role[r] }))} /> : t.enums.role[m.role]}</TD>
                  <TD><StatusBadge status={m.status === "ACTIVE" ? "ACTIVE" : "REVOKED"} label={m.status === "ACTIVE" ? "Activo" : "Revocado"} /></TD>
                  <TD className="hidden md:table-cell text-muted-foreground">{formatDateTime(m.user.lastLoginAt)}</TD>
                  <TD className="text-right">
                    {manageable && m.status === "ACTIVE" ? (
                      <ConfirmAction
                        action={revokeMemberAction.bind(null, slug, m.id)}
                        title={`¿Revocar el acceso de ${m.user.name}?`}
                        description="Dejará de poder operar en este negocio de inmediato."
                        confirmLabel="Revocar acceso"
                        successMessage="Acceso revocado"
                        danger
                      >
                        Revocar
                      </ConfirmAction>
                    ) : null}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
      {invitations.length ? (
        <Card>
          <CardHeader><CardTitle>Invitaciones pendientes</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><Email value={i.email} /> · {t.enums.role[i.role]} · vence {formatDate(i.expiresAt)}</span>
                  <ConfirmAction
                    action={revokeInvitationAction.bind(null, slug, i.id)}
                    title="¿Cancelar la invitación?"
                    description="El enlace enviado dejará de funcionar."
                    confirmLabel="Cancelar invitación"
                    successMessage="Invitación cancelada"
                    variant="ghost"
                  >
                    Cancelar
                  </ConfirmAction>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
