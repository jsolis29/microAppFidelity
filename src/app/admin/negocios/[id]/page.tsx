import Link from "next/link";
import { notFound } from "next/navigation";
import { ImageUpload } from "@/app/panel/[slug]/configuracion/image-upload";
import { BusinessForm } from "@/components/business/business-form";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label } from "@/components/ui/input";
import { PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { formatDate, formatDateTime, t } from "@/i18n";
import { AppError } from "@/server/lib/errors";
import { getBusinessForAdmin } from "@/server/modules/businesses/service";
import { getAppointmentsOverride } from "@/server/modules/barbershop/service";
import { WebsiteCard } from "./website-card";
import { WhatsappCard } from "./whatsapp-card";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { SelectField } from "@/components/ui/form-fields";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { publicFileUrl } from "@/server/storage";
import { requireSuperAdmin } from "@/server/web/session";
import {
  purgeBusinessAction,
  registerAnnualPaymentAction,
  setAppointmentsOverrideAction,
  setBusinessStatusAction,
  setBusinessTrialEndAction,
  updateBusinessAdminAction,
  uploadBusinessImageAdminAction,
} from "../../actions";
import { SubscriptionBadge } from "@/components/business/subscription";
import { TextField } from "@/components/ui/form-fields";
import { subscriptionState } from "@/server/modules/businesses/subscription";
import { utcToZoned } from "@/server/modules/barbershop/scheduling";
import { InviteOwner } from "./invite-owner";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Negocio" };

export default async function AdminBusinessPage({ params }: PageProps<"/admin/negocios/[id]">) {
  const actor = await requireSuperAdmin();
  const { id } = await params;
  const b = await getBusinessForAdmin(actor, id).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const { security } = await getPlatformSettings();
  const appointments = await getAppointmentsOverride(actor, b.id);
  const owner = b.memberships.find((m) => m.role === "OWNER" && m.status === "ACTIVE");
  const sub = subscriptionState(b);
  const st = t.subscription;
  // La prueba dura hasta el final del día indicado: trialEndsAt es la medianoche local siguiente.
  const trialEndsOn = b.trialEndsAt ? utcToZoned(new Date(b.trialEndsAt.getTime() - 1), b.timezone).date : "";
  const reason = <div className="grid gap-1.5"><Label htmlFor="reason">Motivo (opcional)</Label><Input id="reason" name="reason" maxLength={300} /></div>;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={b.name}
        description={`/${b.slug} · ID ${b.id} · creado ${formatDate(b.createdAt)}`}
        actions={
          <>
            <StatusBadge status={b.status} label={t.enums.businessStatus[b.status]} />
            <Link href={`/panel/${b.slug}`} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">Abrir panel</Link>
            {b.status === "ACTIVE" ? <Link href={`/n/${b.slug}`} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4" target="_blank">Página pública</Link> : null}
          </>
        }
      />
      {b.statusReason ? <p className="text-sm text-muted-foreground">Motivo del estado: {b.statusReason}</p> : null}
      <StatGrid className="lg:grid-cols-4">
        <StatCard label="Programas" value={b._count.programs} />
        <StatCard label="Clientes" value={b._count.customerProfiles} />
        <StatCard label="Tarjetas" value={b._count.cards} />
        <StatCard label="Movimientos de sellos" value={b._count.stampTransactions} />
      </StatGrid>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">{st.adminTitle} <SubscriptionBadge status={sub.status} /></CardTitle>
          <CardDescription>{st.adminDescription}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 text-sm">
          <dl className="grid gap-2 sm:grid-cols-3">
            <div><dt className="text-muted-foreground">{st.trialEndsAt}</dt><dd className="font-medium">{b.trialEndsAt ? formatDateTime(b.trialEndsAt, b.timezone) : st.never}</dd></div>
            <div><dt className="text-muted-foreground">{st.paidUntil}</dt><dd className="font-medium">{b.paidUntil ? formatDateTime(b.paidUntil, b.timezone) : st.never}</dd></div>
            <div><dt className="text-muted-foreground">{st.daysLeft}</dt><dd className="font-medium">{sub.daysLeft}</dd></div>
          </dl>
          <ActionForm action={setBusinessTrialEndAction.bind(null, b.id)} successMessage={st.trialSaved} className="sm:grid-cols-[1fr_auto] sm:items-end">
            <TextField label={st.setTrial} name="trialEndsOn" type="date" defaultValue={trialEndsOn} hint={st.setTrialHint} required />
            <SubmitButton>{st.saveTrial}</SubmitButton>
          </ActionForm>
          <div>
            <ConfirmAction
              action={registerAnnualPaymentAction.bind(null, b.id)}
              title={st.registerPaymentConfirm}
              description={st.registerPaymentDescription}
              confirmLabel={st.registerPayment}
              successMessage={st.paymentRegistered}
              extra={<div className="grid gap-1.5"><Label htmlFor="note">{st.paymentNote}</Label><Input id="note" name="note" maxLength={300} /></div>}
            >
              {st.registerPayment}
            </ConfirmAction>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Equipo y propietario</CardTitle></CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <ul className="divide-y divide-divider">
            {b.memberships.map((m) => (
              <li key={m.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{m.user.name} · <Email value={m.user.email} /></span>
                <span className="text-muted-foreground">{t.enums.role[m.role]} · {m.status === "ACTIVE" ? "activo" : "revocado"}</span>
              </li>
            ))}
            {b.invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2 text-muted-foreground">
                <span><Email value={i.email} /> (invitación pendiente)</span>
                <span>{t.enums.role[i.role]} · vence {formatDateTime(i.expiresAt)}</span>
              </li>
            ))}
          </ul>
          {!owner ? <InviteOwner businessId={b.id} /> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Marca</CardTitle></CardHeader>
        <CardContent className="grid gap-6 sm:grid-cols-2">
          <div><p className="type-eyebrow mb-2">Logo</p><ImageUpload action={uploadBusinessImageAdminAction.bind(null, b.id, "logo")} currentUrl={publicFileUrl(b.logoKey)} label="Subir logo" /></div>
          <div><p className="type-eyebrow mb-2">Icono</p><ImageUpload action={uploadBusinessImageAdminAction.bind(null, b.id, "icon")} currentUrl={publicFileUrl(b.iconKey)} label="Subir icono" square /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Información</CardTitle></CardHeader>
        <CardContent><BusinessForm action={updateBusinessAdminAction.bind(null, b.id)} defaults={b} showSlug /></CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.barbershop.adminTitle}</CardTitle>
          <CardDescription>
            {t.barbershop.adminDescription} {t.barbershop.adminEnabledNow}: <strong>{appointments.enabled ? t.barbershop.adminModes.on : t.barbershop.adminModes.off}</strong>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={setAppointmentsOverrideAction.bind(null, b.id)} successMessage={t.barbershop.saved} className="sm:grid-cols-[1fr_auto] sm:items-end">
            <SelectField
              label={t.barbershop.adminMode}
              name="mode"
              defaultValue={appointments.mode}
              options={(["auto", "on", "off"] as const).map((m) => ({ value: m, label: t.barbershop.adminModes[m] }))}
            />
            <SubmitButton>{t.barbershop.save}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>

      <WebsiteCard businessId={b.id} />

      {appointments.enabled ? <WhatsappCard businessId={b.id} timezone={b.timezone} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>Estado del negocio</CardTitle>
          <CardDescription>Suspender bloquea las operaciones del negocio y su página pública. Archivar lo retira; tras {security.retentionDaysBeforePurge} días archivado puede eliminarse definitivamente.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {b.status === "ACTIVE" ? (
            <ConfirmAction action={setBusinessStatusAction.bind(null, b.id, "SUSPENDED")} title="¿Suspender el negocio?" description="El equipo no podrá operar y la página pública dejará de estar disponible." confirmLabel="Suspender" successMessage="Negocio suspendido" extra={reason} danger>
              Suspender
            </ConfirmAction>
          ) : (
            <ConfirmAction action={setBusinessStatusAction.bind(null, b.id, "ACTIVE")} title="¿Reactivar el negocio?" description="Volverá a operar con normalidad." confirmLabel="Reactivar" successMessage="Negocio reactivado">
              Reactivar
            </ConfirmAction>
          )}
          {b.status !== "ARCHIVED" ? (
            <ConfirmAction action={setBusinessStatusAction.bind(null, b.id, "ARCHIVED")} title="¿Archivar el negocio?" description="Se retira de la plataforma conservando sus datos." confirmLabel="Archivar" successMessage="Negocio archivado" extra={reason} danger>
              Archivar
            </ConfirmAction>
          ) : (
            <ConfirmAction
              action={purgeBusinessAction.bind(null, b.id)}
              title="Eliminar definitivamente"
              description={`Se borrarán todos los datos del negocio (clientes, tarjetas, historial). Archivado desde ${formatDate(b.archivedAt)}. Escribe el slug para confirmar.`}
              confirmLabel="Eliminar para siempre"
              successMessage="Negocio eliminado"
              extra={<div className="grid gap-1.5"><Label htmlFor="confirmSlug">Escribe «{b.slug}»</Label><Input id="confirmSlug" name="confirmSlug" autoComplete="off" /></div>}
              danger
            >
              Eliminar definitivamente
            </ConfirmAction>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
