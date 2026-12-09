import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/i18n";

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Inicio de sesión",
  "auth.password_reset": "Contraseña restablecida",
  "business.created": "Negocio creado",
  "business.updated": "Negocio editado",
  "business.settings_updated": "Configuración editada",
  "business.logo_updated": "Logo actualizado",
  "business.icon_updated": "Icono actualizado",
  "business.suspended": "Negocio suspendido",
  "business.reactivated": "Negocio reactivado",
  "business.archived": "Negocio archivado",
  "business.purged": "Negocio eliminado",
  "program.created": "Programa creado",
  "program.updated": "Programa editado",
  "program.archived": "Programa archivado",
  "program.image_updated": "Imagen de programa",
  "card.issued": "Tarjeta emitida",
  "stamp.added": "Sello agregado",
  "stamp.adjusted": "Ajuste de sellos",
  "reward.redeemed": "Recompensa canjeada",
  "staff.invited": "Invitación enviada",
  "staff.invitation_accepted": "Invitación aceptada",
  "staff.invitation_revoked": "Invitación cancelada",
  "staff.revoked": "Acceso revocado",
  "staff.role_changed": "Rol cambiado",
  "customer.anonymized": "Datos de cliente eliminados",
  "customer.data_exported": "Datos de cliente exportados",
  "user.suspended": "Usuario suspendido",
  "user.reactivated": "Usuario reactivado",
  "user.platform_role_changed": "Rol de plataforma cambiado",
  "user.access_reset": "Acceso restablecido",
  "platform.settings_updated": "Configuración global",
};

export function AuditTable({
  items,
  showBusiness,
}: {
  items: { id: string; createdAt: Date; action: string; actorType: string; actorName: string | null; entityType: string; entityId: string | null; businessId: string | null; metadata: unknown; ip: string | null }[];
  showBusiness?: boolean;
}) {
  return (
    <div className="rounded-lg border bg-white">
      <Table>
        <THead>
          <tr>
            <TH>Fecha</TH>
            <TH>Acción</TH>
            <TH>Actor</TH>
            <TH className="hidden md:table-cell">Detalle</TH>
            {showBusiness ? <TH className="hidden lg:table-cell">Negocio</TH> : null}
          </tr>
        </THead>
        <TBody>
          {items.map((i) => (
            <TR key={i.id}>
              <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(i.createdAt)}</TD>
              <TD>{ACTION_LABELS[i.action] ?? i.action}</TD>
              <TD>{i.actorName ?? (i.actorType === "CUSTOMER" ? "Cliente" : i.actorType === "SYSTEM" ? "Sistema" : "—")}</TD>
              <TD className="hidden max-w-xs truncate font-mono text-xs text-muted-foreground md:table-cell">
                {i.entityType}{i.metadata ? ` ${JSON.stringify(i.metadata)}` : ""}
              </TD>
              {showBusiness ? <TD className="hidden font-mono text-xs text-muted-foreground lg:table-cell">{i.businessId?.slice(0, 8) ?? "plataforma"}</TD> : null}
            </TR>
          ))}
          {items.length === 0 ? <TR><TD colSpan={5} className="text-muted-foreground">Sin registros.</TD></TR> : null}
        </TBody>
      </Table>
    </div>
  );
}
