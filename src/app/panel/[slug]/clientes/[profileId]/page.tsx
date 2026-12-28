import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getCustomerDetail } from "@/server/modules/cards/service";
import { getCustomerVisits, getUpcomingAppointments } from "@/server/modules/barbershop/visits";
import { listPublicPrograms } from "@/server/modules/programs/service";
import { getConsentOverview } from "@/server/modules/messaging/consent";
import { getProfileExclusion } from "@/server/modules/messaging/exclusions";
import Link from "next/link";
import { Alert } from "@/components/ui/misc";
import { requireBusiness } from "@/server/web/session";
import { anonymizeCustomerAction, cardWhatsAppAction, excludeProfileContactAction } from "../../actions";
import { AdjustStamps } from "./adjust-stamps";
import { EditCustomer } from "./edit-customer";
import { NewCard } from "./new-card";
import { SendCardWhatsApp } from "./send-whatsapp";
import { WithdrawConsent } from "./withdraw-consent";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Cliente" };

export default async function CustomerPage({ params }: PageProps<"/panel/[slug]/clientes/[profileId]">) {
  const { slug, profileId } = await params;
  const b = await requireBusiness(slug);
  const p = await getCustomerDetail(b.actor, b.businessId, profileId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  // Solo con el módulo de citas activo (si no, devuelve null y no se muestra el bloque).
  const visits = await getCustomerVisits(b.actor, b.businessId, p.id);
  // Citas agendadas (si el módulo de citas está activo) para enlazar a cada una desde la ficha.
  const upcomingAppts = await getUpcomingAppointments(b.actor, b.businessId, p.id);
  const canCreateCard = can(b.actor, "stamp:create", b.businessId) && !p.anonymizedAt;
  const canSendWhatsApp = can(b.actor, "card:read", b.businessId) && !p.anonymizedAt && !!p.phone;
  const programs = canCreateCard ? await listPublicPrograms(b.businessId) : [];
  const canAdjust = can(b.actor, "stamp:adjust", b.businessId);
  const canRename = can(b.actor, "customer:update", b.businessId) && !p.anonymizedAt;
  const canPrivacy = can(b.actor, "customer:privacy", b.businessId);
  const canWithdrawConsent = can(b.actor, "consent:withdraw", b.businessId) && !p.anonymizedAt;
  // Estado e historial de consentimiento (PRO-15): solo OWNER y MANAGER.
  const consent = can(b.actor, "consent:read", b.businessId) ? await getConsentOverview(b.actor, b.businessId, p.id) : null;
  const cs = t.consent.staff;
  // Lista "no contactar" (INC-09, PRO-RN-23): estado para quien ve el consentimiento; bloquear, OWNER y MANAGER.
  const exclusion = consent ? await getProfileExclusion(b.actor, b.businessId, p.id) : null;
  const canExclude = !!consent?.phoneE164 && !p.anonymizedAt && !exclusion && can(b.actor, "contact:exclude", b.businessId);
  const xs = t.exclusions;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={p.displayName}
        description={
          p.anonymizedAt ? (
            `Datos anonimizados el ${formatDate(p.anonymizedAt)}`
          ) : (
            <>
              {p.cedula ? <>cédula {p.cedula} · </> : null}
              <Email value={p.customer.email ?? ""} />
              {p.phone ? ` · ${p.phone}` : ""} · cliente desde {formatDate(p.createdAt)}
            </>
          )
        }
        actions={
          canRename ? (
            <EditCustomer
              key={`${p.displayName}|${p.cedula ?? ""}|${p.customer.email ?? ""}|${p.phone ?? ""}`}
              slug={slug}
              profileId={p.id}
              name={p.displayName}
              cedula={p.cedula}
              email={p.customer.email}
              phone={p.phone}
            />
          ) : null
        }
      />
      {upcomingAppts.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Citas agendadas</CardTitle>
            <CardDescription>
              {upcomingAppts.length === 1 ? "1 cita próxima" : `${upcomingAppts.length} citas próximas`}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {upcomingAppts.map((appt) => (
              <div key={appt.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <p className="font-semibold">{formatDateTime(appt.startsAt, appt.timezone)}</p>
                  <p className="text-sm text-muted-foreground">
                    {appt.serviceName}
                    {appt.professionalName ? ` · ${appt.professionalName}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={appt.status} label={t.enums.appointmentStatus[appt.status]} />
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/panel/${slug}/agenda/${appt.id}`}>Ver cita</Link>
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
      {visits ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.visits.title}</CardTitle>
            <CardDescription>
              {visits.total === 0
                ? t.visits.none
                : t.visits.breakdown.replace("{n}", String(visits.fromAppointments)).replace("{m}", String(visits.fromStamps))}
            </CardDescription>
          </CardHeader>
          {visits.total > 0 ? (
            <CardContent className="grid gap-1 text-sm sm:grid-cols-2">
              <p>
                {t.visits.total}: <span className="font-semibold">{visits.total}</span>
              </p>
              <p>
                {t.visits.last}: <span className="font-semibold">{formatDateTime(visits.lastVisitAt, visits.timezone)}</span>
              </p>
            </CardContent>
          ) : null}
        </Card>
      ) : null}
      {consent || canWithdrawConsent ? (
        <Card>
          <CardHeader>
            <CardTitle>{cs.title}</CardTitle>
            <CardDescription>{cs.description}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {consent ? (
              <>
                <div className="grid gap-1 text-sm sm:grid-cols-2">
                  <p>
                    {t.enums.consentChannel.WHATSAPP}:{" "}
                    <span className="font-semibold">
                      {consent.contactability.ok ? cs.contactable : cs.notContactable[consent.contactability.reason]}
                    </span>
                    {consent.whatsapp.since ? <span className="text-muted-foreground"> · {formatDateTime(consent.whatsapp.since)}</span> : null}
                  </p>
                  <p>
                    {t.enums.consentChannel.GENERAL}:{" "}
                    <span className="font-semibold">
                      {consent.general.status === "GRANTED" ? t.enums.consentAction.GRANTED : consent.general.status === "WITHDRAWN" ? t.enums.consentAction.WITHDRAWN : "—"}
                    </span>
                  </p>
                  <p>
                    {cs.phoneE164}: <span className="font-mono">{consent.phoneE164 ?? "—"}</span>
                  </p>
                </div>
                <div>
                  <h3 className="type-eyebrow mb-2">{cs.history}</h3>
                  <Table framed>
                    <THead>
                      <tr>
                        <TH>{cs.columns.date}</TH>
                        <TH>{cs.columns.channel}</TH>
                        <TH>{cs.columns.action}</TH>
                        <TH className="hidden sm:table-cell">{cs.columns.source}</TH>
                        <TH className="hidden md:table-cell">{cs.columns.phone}</TH>
                        <TH className="hidden md:table-cell">{cs.columns.actor}</TH>
                        <TH className="hidden lg:table-cell">{cs.columns.note}</TH>
                      </tr>
                    </THead>
                    <TBody>
                      {consent.history.map((r) => (
                        <TR key={r.id}>
                          <TD className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TD>
                          <TD>{t.enums.consentChannel[r.channel]}</TD>
                          <TD>{t.enums.consentAction[r.action]}</TD>
                          <TD className="hidden sm:table-cell">{t.enums.consentSource[r.source]}</TD>
                          <TD className="hidden md:table-cell font-mono">{r.phoneE164 ?? "—"}</TD>
                          <TD className="hidden md:table-cell">
                            {r.actorType === "USER" ? (r.actorName ?? "—") : r.actorType === "CUSTOMER" ? cs.actorCustomer : cs.actorSystem}
                          </TD>
                          <TD className="hidden lg:table-cell text-muted-foreground">{r.note ?? "—"}</TD>
                        </TR>
                      ))}
                      {consent.history.length === 0 ? (
                        <TR><TD colSpan={7} className="text-muted-foreground">{cs.noHistory}</TD></TR>
                      ) : null}
                    </TBody>
                  </Table>
                </div>
              </>
            ) : null}
            {exclusion ? (
              <Alert tone="warning">
                {xs.profile.excluded} ({xs.reasons[exclusion.reason]}).{" "}
                <Link href={`/panel/${slug}/promociones/no-contactar`} className="font-medium underline underline-offset-4">
                  {xs.link}
                </Link>
              </Alert>
            ) : null}
            {canExclude ? (
              <div className="grid gap-2 rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">{xs.profile.actionHint}</p>
                <div>
                  <ConfirmAction
                    action={excludeProfileContactAction.bind(null, slug, p.id)}
                    title={`${xs.profile.action}: ${consent!.phoneE164}`}
                    description={xs.profile.actionHint}
                    confirmLabel={xs.profile.action}
                    successMessage={xs.profile.done}
                    size="lg"
                    danger
                    extra={
                      <label className="grid gap-1.5 text-sm font-medium">
                        {xs.reasonLabel}
                        <Select name="reason" defaultValue="CUSTOMER_REQUEST" className="font-normal">
                          {(Object.keys(xs.reasons) as (keyof typeof xs.reasons)[]).map((r) => (
                            <option key={r} value={r}>
                              {xs.reasons[r]}
                            </option>
                          ))}
                        </Select>
                      </label>
                    }
                  >
                    {xs.profile.action}
                  </ConfirmAction>
                </div>
              </div>
            ) : null}
            {canWithdrawConsent ? <WithdrawConsent slug={slug} profileId={p.id} /> : null}
          </CardContent>
        </Card>
      ) : null}
      {p.cards.map((c) => (
        <Card key={c.id}>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="min-w-0">
              <CardTitle>{c.program.stampIcon} {c.program.name}</CardTitle>
              <CardDescription className="font-mono">{c.publicCode}</CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <span className="type-title text-2xl tabular-nums">{c.stampCount}<span className="text-base text-muted-foreground">/{c.program.stampsRequired}</span></span>
              <StatusBadge status={c.status} label={t.enums.cardStatus[c.status]} />
              {canSendWhatsApp && c.status !== "REVOKED" ? (
                <SendCardWhatsApp openAction={cardWhatsAppAction.bind(null, slug, c.id)} />
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            {c.rewards.length ? (
              <div>
                <h3 className="type-eyebrow mb-2">Recompensas</h3>
                <ul className="grid gap-1 text-sm">
                  {c.rewards.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={r.status} label={t.enums.rewardStatus[r.status]} />
                      {r.description} · ciclo {r.cycle}
                      {r.redeemedAt ? <span className="text-muted-foreground">· {formatDateTime(r.redeemedAt)} por {r.redeemedBy?.name ?? "—"}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <h3 className="type-eyebrow mb-2">Historial de sellos</h3>
              <Table framed>
                <THead>
                  <tr><TH>Fecha</TH><TH>Tipo</TH><TH>Cambio</TH><TH className="hidden sm:table-cell">Empleado</TH><TH className="hidden md:table-cell">Motivo</TH></tr>
                </THead>
                <TBody>
                  {c.stampTransactions.map((tx) => (
                    <TR key={tx.id}>
                      <TD className="whitespace-nowrap">{formatDateTime(tx.createdAt)}</TD>
                      <TD>{t.enums.txType[tx.type]}</TD>
                      <TD className="tabular-nums">{tx.delta > 0 ? `+${tx.delta}` : tx.delta}</TD>
                      <TD className="hidden sm:table-cell">{tx.performedBy?.name ?? "Sistema"}</TD>
                      <TD className="hidden md:table-cell text-muted-foreground">{tx.reason ?? "—"}</TD>
                    </TR>
                  ))}
                  {c.stampTransactions.length === 0 ? (
                    <TR><TD colSpan={5} className="text-muted-foreground">Sin movimientos.</TD></TR>
                  ) : null}
                </TBody>
              </Table>
            </div>
            {canAdjust && c.status === "ACTIVE" ? <AdjustStamps slug={slug} cardId={c.id} /> : null}
          </CardContent>
        </Card>
      ))}
      {canCreateCard && programs.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Inscribir en un programa</CardTitle>
            <CardDescription>Crea una tarjeta de sellos para este cliente en uno de tus programas activos.</CardDescription>
          </CardHeader>
          <CardContent>
            <NewCard slug={slug} profileId={p.id} programs={programs} />
          </CardContent>
        </Card>
      ) : null}
      {canPrivacy && !p.anonymizedAt ? (
        <Card>
          <CardHeader>
            <CardTitle>Privacidad</CardTitle>
            <CardDescription>Atiende las solicitudes de acceso o eliminación de datos del cliente.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={`/panel/${slug}/clientes/${p.id}/exportar`}>Exportar datos (JSON)</a>
            </Button>
            <ConfirmAction
              action={anonymizeCustomerAction.bind(null, slug, p.id)}
              title="¿Eliminar los datos de este cliente?"
              description="Se anonimizan su nombre y teléfono, y sus tarjetas en este negocio quedan revocadas. El historial se conserva sin datos personales. No se puede deshacer."
              confirmLabel="Eliminar datos"
              successMessage="Datos del cliente eliminados"
              danger
            >
              Eliminar datos del cliente
            </ConfirmAction>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
