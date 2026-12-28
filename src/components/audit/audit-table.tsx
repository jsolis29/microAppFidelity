import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/i18n";

/** Etiqueta en español de cada acción auditada (una prueba exige que toda acción usada en src/server tenga una). */
export const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Inicio de sesión",
  "auth.password_reset": "Contraseña restablecida",
  "business.created": "Negocio creado",
  "business.trial_started": "Prueba gratuita iniciada",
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
  "customer.renamed": "Nombre de cliente corregido",
  "customer.updated": "Datos de cliente actualizados",
  "customer.registered_in_person": "Cliente registrado en el local",
  "user.suspended": "Usuario suspendido",
  "user.reactivated": "Usuario reactivado",
  "user.platform_role_changed": "Rol de plataforma cambiado",
  "user.access_reset": "Acceso restablecido",
  "platform.settings_updated": "Configuración global",
  "business.payment_registered": "Pago registrado",
  "business.trial_set": "Prueba gratuita configurada",
  "business.booking_link": "Enlace para agendar actualizado",
  "business.appointments_override": "Módulo de citas activado o desactivado",
  "business.website_updated": "Sitio web activado, desactivado o con otro dominio",
  "business.website_content_updated": "Contenido del sitio web actualizado",
  "business.appointment_stamp_settings": "Sello por cita configurado",
  "professional.created": "Profesional creado",
  "professional.updated": "Profesional editado",
  "professional.activated": "Profesional activado",
  "professional.deactivated": "Profesional desactivado",
  "professional.linked": "Profesional vinculado a un miembro del equipo",
  "professional.unlinked": "Profesional desvinculado del equipo",
  "professional.schedule_replaced": "Horario de profesional actualizado",
  "professional.time_off_added": "Día libre agregado",
  "professional.time_off_removed": "Día libre quitado",
  "service.created": "Servicio creado",
  "service.updated": "Servicio editado",
  "service.activated": "Servicio activado",
  "service.deactivated": "Servicio desactivado",
  "appointment.created": "Cita creada",
  "appointment.series_created": "Citas recurrentes creadas",
  "appointment.series_cancelled": "Citas recurrentes canceladas",
  "whatsapp.settings_updated": "WhatsApp del negocio configurado",
  "whatsapp.credentials_updated": "Datos de Meta para WhatsApp actualizados",
  "whatsapp.connection_checked": "Conexión de WhatsApp comprobada",
  "whatsapp.templates_synced": "Plantillas de WhatsApp actualizadas",
  "whatsapp.test_sent": "Mensaje de prueba de WhatsApp",
  "appointment.updated": "Cita editada",
  "appointment.customer_linked": "Visita vinculada a un cliente",
  "appointment.rescheduled": "Cita reprogramada",
  "appointment.confirmed": "Cita confirmada",
  "appointment.cancelled": "Cita cancelada",
  "appointment.completed": "Cita atendida",
  "appointment.no_show": "Cliente no asistió",
  "appointment.walk_in": "Llegada sin cita",
  "appointment.attendance_voided": "Asistencia anulada",
  "appointment.reminder_opened": "Recordatorio de cita abierto (WhatsApp)",
  "appointment.stamp_denied": "Sello por cita no otorgado",
  "consent.granted": "Consentimiento de marketing otorgado",
  "consent.withdrawn": "Consentimiento de marketing retirado",
  "promotion.created": "Promoción creada",
  "promotion.updated": "Promoción editada",
  "promotion.activated": "Promoción activada",
  "promotion.paused": "Promoción pausada",
  "promotion.resumed": "Promoción reanudada",
  "promotion.ended": "Promoción finalizada",
  "promotion.duplicated": "Promoción duplicada",
  "contact_exclusion.added": "Número agregado a no contactar",
  "contact_exclusion.removed": "Número quitado de no contactar",
  "campaign.created": "Borrador de campaña creado",
  "campaign.updated": "Borrador de campaña editado",
  "campaign.deleted": "Borrador de campaña eliminado",
  "campaign.prepared": "Envío de campaña preparado",
  "campaign.closed": "Campaña cerrada",
  "campaign_recipient.opened": "WhatsApp abierto con un cliente",
  "campaign_recipient.excluded": "Cliente excluido del envío",
  "campaign_recipient.marked_sent": "Marcado como enviado",
  "campaign_recipient.skipped": "Cliente saltado en el envío",
  "campaign_recipient.undone": "Marca de envío deshecha",
  "wallet.apple_pass_issued": "Pase de Apple Wallet emitido",
  "wallet.google_pass_issued": "Pase de Google Wallet emitido",
};

export function AuditTable({
  items,
  showBusiness,
}: {
  items: { id: string; createdAt: Date; action: string; actorType: string; actorName: string | null; entityType: string; entityId: string | null; businessId: string | null; metadata: unknown; ip: string | null }[];
  showBusiness?: boolean;
}) {
  return (
    <Table framed>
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
  );
}
