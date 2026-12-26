import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { StatusText } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TextAreaField } from "@/components/ui/form-fields";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label } from "@/components/ui/input";
import { Alert, PageHeader } from "@/components/ui/misc";
import { formatDate, formatDateTime, formatMoney, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { canReschedule } from "@/server/modules/barbershop/appointments";
import { LINK_CUSTOMER_WINDOW_DAYS } from "@/server/modules/barbershop/links";
import { getAppointment, getBookingSetup } from "@/server/modules/barbershop/agenda-service";
import { getAppointmentWhatsapp } from "@/server/modules/whatsapp/service";
import { WhatsappMessages } from "@/components/whatsapp/messages";
import { getAppointmentReminder } from "@/server/modules/barbershop/reminder-service";
import { addDaysToDate, formatTimeOfDay, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { requireBusiness } from "@/server/web/session";
import { STATUS_TONE } from "../status-tone";
import {
  cancelSeriesAction,
  findSlotsAction,
  linkAppointmentCustomerAction,
  openReminderAction,
  rescheduleAppointmentAction,
  searchAgendaCustomersAction,
  stampAppointmentAction,
  updateAppointmentAction,
  voidAttendanceAction,
} from "../actions";
import { BookingForm, CustomerPicker } from "../booking-form";
import { ReminderButton } from "./reminder-button";

export const metadata = { title: "Cita" };

const a = t.agenda;

function asNotFound(e: unknown): never {
  if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
  throw e;
}

export default async function AppointmentPage({ params }: PageProps<"/panel/[slug]/agenda/[appointmentId]">) {
  const { slug, appointmentId } = await params;
  const b = await requireBusiness(slug);
  const agendaHref = `/panel/${slug}/agenda`;
  if (!can(b.actor, "appointment:manage", b.businessId)) redirect(agendaHref);
  const appt = await getAppointment(b.actor, b.businessId, appointmentId).catch(asNotFound);
  const setup = await getBookingSetup(b.actor, b.businessId);
  const reminder = await getAppointmentReminder(b.actor, b.businessId, appt.id);
  const whatsapp = await getAppointmentWhatsapp(b.actor, b.businessId, appt.id);
  const rm = a.reminder;
  const start = utcToZoned(appt.startsAt, appt.timezone);
  const end = utcToZoned(appt.endsAt, appt.timezone);
  const editable = canReschedule(appt.status);
  const activeProfessional = setup.professionals.some((p) => p.id === appt.professionalId);
  const canVoid = appt.canVoidAttendance && can(b.actor, "attendance:void", b.businessId);
  const when = (d: Date) => {
    const z = utcToZoned(d, appt.timezone);
    return `${formatDate(`${z.date}T12:00:00Z`, { day: "numeric", month: "short" }, "UTC")} ${formatTimeOfDay(z.minute)}`;
  };
  const canStamp = appt.canOfferStamp && can(b.actor, "stamp:create", b.businessId);
  // Ajuste manual de sellos (ficha del cliente): para corregir el sello de una asistencia anulada.
  const adjustHref = appt.profileId && can(b.actor, "stamp:adjust", b.businessId) ? `/panel/${slug}/clientes/${appt.profileId}` : null;
  const searchCustomers = can(b.actor, "customer:read", b.businessId) ? searchAgendaCustomersAction.bind(null, slug) : null;
  // INC-14 (CIT-17): vincular una visita atendida sin registro a un cliente (30 días). Vincular nunca da sello.
  const canLink = appt.linkCustomerProblem === null && searchCustomers !== null;
  const lk = a.link;
  const linkStampNote = appt.stampMode === "OFF" ? lk.noStampOff : appt.isStampDay ? lk.noStampToday : lk.noStampOtherDay;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={`${agendaHref}?vista=dia&fecha=${appt.date}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" /> {a.backToAgenda}
        </Link>
      </div>
      <PageHeader
        title={`${a.appointmentTitle}: ${appt.customerName}`}
        actions={
          <StatusText tone={STATUS_TONE[appt.status]} className="rounded-full border border-border bg-surface px-3 py-1.5 text-sm">
            {t.enums.appointmentStatus[appt.status]}
          </StatusText>
        }
      />
      <Card>
        <CardContent className="grid gap-1 pt-5 text-sm">
          <p className="type-title text-lg first-letter:uppercase">
            {formatDate(`${appt.date}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" }, "UTC")} · {formatTimeOfDay(start.minute)}–{formatTimeOfDay(end.minute)}
          </p>
          <p>
            {appt.serviceName} · {appt.durationMinutes} {t.barbershop.minutes}
            {appt.priceCents !== null ? ` · ${formatMoney(appt.priceCents, setup.currency)}` : null}
            {` · ${appt.professionalName}`}
          </p>
          {appt.customerPhone ? (
            <p className="text-muted-foreground">
              {a.customerPhone}: {appt.customerPhone}
            </p>
          ) : null}
          {appt.notes ? <p className="whitespace-pre-line text-muted-foreground">{appt.notes}</p> : null}
        </CardContent>
      </Card>

      {appt.series ? (
        <Card>
          <CardHeader>
            <CardTitle>{a.series.cardTitle}</CardTitle>
            <CardDescription>
              {a.series.every[appt.series.everyWeeks as keyof typeof a.series.every]} · {a.series.until.replace("{fecha}", formatDate(`${appt.series.endsOn}T12:00:00Z`, { day: "numeric", month: "long", year: "numeric" }, "UTC"))}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <p className="text-muted-foreground">{a.series.cardHint}</p>
            {editable && appt.series.activeFromHere > 1 ? (
              <div>
                <ConfirmAction
                  action={cancelSeriesAction.bind(null, slug, appt.id, { expectedStatus: appt.status, expectedStartsAt: appt.startsAt.toISOString() })}
                  title={a.series.cancelTitle.replace("{n}", String(appt.series.activeFromHere))}
                  description={a.series.cancelDescription}
                  confirmLabel={a.series.cancelConfirm}
                  successMessage={a.series.cancelled}
                  danger
                  extra={
                    <div className="grid gap-1.5">
                      <Label htmlFor="series-reason">{a.cancelReason}</Label>
                      <Input id="series-reason" name="reason" maxLength={200} />
                    </div>
                  }
                >
                  {a.series.cancelButton.replace("{n}", String(appt.series.activeFromHere))}
                </ConfirmAction>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {whatsapp ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.whatsapp.panelTitle}</CardTitle>
            {whatsapp.simulatedMode ? <CardDescription>{t.whatsapp.panelSimulated}</CardDescription> : null}
          </CardHeader>
          <CardContent>
            <WhatsappMessages messages={whatsapp.messages} timezone={appt.timezone} empty={t.whatsapp.panelEmpty} />
          </CardContent>
        </Card>
      ) : null}

      {editable || reminder.lastOpenedAt ? (
        <Card>
          <CardHeader>
            <CardTitle>{rm.title}</CardTitle>
            <CardDescription>{rm.description}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {reminder.lastOpenedAt ? (
              <p className="font-medium">
                {rm.lastOpened.replace("{fecha}", formatDateTime(reminder.lastOpenedAt, appt.timezone))}
                {reminder.lastOpenedByName ? ` ${rm.lastOpenedBy.replace("{nombre}", reminder.lastOpenedByName)}` : ""}
              </p>
            ) : null}
            {reminder.lastOpenedStale ? <Alert tone="warning">{rm.stale[reminder.lastOpenedStale]}</Alert> : null}
            {reminder.eligible && reminder.text ? (
              <>
                <p className="text-muted-foreground">
                  {rm.to}: <span className="tabular-nums text-foreground">{reminder.phoneLabel}</span>
                  {reminder.source ? ` (${rm[`source${reminder.source}`]})` : ""}
                </p>
                {reminder.landline ? <Alert tone="warning">{rm.landline}</Alert> : null}
                <div className="grid gap-1">
                  <p className="text-xs font-medium text-muted-foreground">{rm.preview}</p>
                  <p className="whitespace-pre-line break-words rounded-md border border-divider bg-background p-3">{reminder.text}</p>
                </div>
                <ReminderButton timezone={appt.timezone} opened={reminder.lastOpenedAt !== null && !reminder.lastOpenedStale} openAction={openReminderAction.bind(null, slug, appt.id)} />
              </>
            ) : reminder.problemMessage ? (
              <p className="text-muted-foreground">{reminder.problemMessage}</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canLink ? (
        <Card>
          <CardHeader>
            <CardTitle>{lk.title}</CardTitle>
            <CardDescription>{lk.description}</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={linkAppointmentCustomerAction.bind(null, slug, appt.id)} successMessage={lk.done}>
              <p className="text-sm text-muted-foreground">{linkStampNote}</p>
              <CustomerPicker searchCustomers={searchCustomers} registeredOnly linkSubmit={{ label: lk.submit, warning: lk.hint, pickFirst: lk.pickFirst }} />
            </ActionForm>
          </CardContent>
        </Card>
      ) : appt.linkCustomerProblem === "TOO_OLD" ? (
        <p className="text-sm text-muted-foreground">{lk.tooOld.replace("{n}", String(LINK_CUSTOMER_WINDOW_DAYS))}</p>
      ) : null}

      {appt.attendanceVoidedAt ? (
        <Alert tone="warning">
          {a.attendanceVoided}
          {appt.attendanceVoidReason ? `: ${appt.attendanceVoidReason}` : ""}
        </Alert>
      ) : null}
      {appt.stampStatus === "GRANTED" ? <Alert tone="success">{a.stampGrantedBadge}</Alert> : null}
      {appt.stampProblem && appt.stampStatus === "DENIED" ? (
        <Alert tone="warning">
          {appt.stampProblem} {canStamp ? a.stampRetryHint : ""}
        </Alert>
      ) : null}
      {appt.attendanceVoidedAt && appt.appointmentStamp ? (
        <Alert tone="warning">
          {a.voidStampWarning}{" "}
          {adjustHref ? (
            <Link href={adjustHref} className="underline">
              {a.voidStampLink}
            </Link>
          ) : null}
        </Alert>
      ) : null}
      {appt.stampWindowClosed ? <Alert tone="info">{a.stampWindowClosed}</Alert> : null}
      {canStamp ? (
        <ActionForm action={stampAppointmentAction.bind(null, slug, appt.id)} successMessage={a.stampGranted}>
          <div>
            <SubmitButton pendingText={a.giveStamp}>{a.giveStamp}</SubmitButton>
          </div>
        </ActionForm>
      ) : null}
      {canVoid ? (
        <div>
          <ConfirmAction
            action={voidAttendanceAction.bind(null, slug, appt.id)}
            title={a.voidTitle}
            description={
              <>
                {a.voidDescription}
                <span className="mt-2 block font-medium">{appt.appointmentStamp ? a.voidStampWarning : a.noVoidStamp}</span>
                {appt.appointmentStamp && adjustHref ? (
                  <Link href={adjustHref} className="mt-1 block underline">
                    {a.voidStampLink}
                  </Link>
                ) : null}
              </>
            }
            confirmLabel={a.voidAttendance}
            successMessage={a.voided}
            danger
            extra={
              <div className="grid gap-1.5">
                <Label htmlFor="void-reason">{a.voidReason}</Label>
                <Input id="void-reason" name="reason" minLength={3} maxLength={200} required />
              </div>
            }
          >
            {a.voidAttendance}
          </ConfirmAction>
        </div>
      ) : null}
      {!editable ? null : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{a.rescheduleTitle}</CardTitle>
              <CardDescription>{a.rescheduleHint}</CardDescription>
            </CardHeader>
            <CardContent>
              <BookingForm
                mode="reschedule"
                action={rescheduleAppointmentAction.bind(null, slug, appt.id)}
                findSlots={findSlotsAction.bind(null, slug)}
                searchCustomers={null}
                services={setup.services.map((s) => ({ id: s.id, label: `${s.name} · ${s.durationMinutes} ${t.barbershop.minutes}` }))}
                professionals={setup.professionals}
                timezone={setup.timezone}
                minDate={setup.today}
                maxDate={addDaysToDate(setup.today, appt.rescheduleWindowDays)}
                windowDays={appt.rescheduleWindowDays}
                agendaHref={agendaHref}
                excludeAppointmentId={appt.id}
                initial={{
                  serviceId: setup.services.some((s) => s.id === appt.serviceId) ? appt.serviceId : undefined,
                  professionalId: activeProfessional ? appt.professionalId : undefined,
                  date: appt.date >= setup.today ? appt.date : setup.today,
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{a.editTitle}</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={updateAppointmentAction.bind(null, slug, appt.id)} successMessage={a.editSaved}>
                <CustomerPicker searchCustomers={searchCustomers} optional />
                <TextAreaField label={a.notes} name="notes" maxLength={500} rows={3} defaultValue={appt.notes ?? ""} hint={a.notesHint} />
                <div>
                  <SubmitButton>{a.saveEdit}</SubmitButton>
                </div>
              </ActionForm>
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{a.history}</CardTitle>
        </CardHeader>
        <CardContent>
          {appt.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">{a.noHistory}</p>
          ) : (
            <ol className="grid gap-2 text-sm">
              {appt.events.map((e) => {
                const d = (e.data ?? {}) as { from?: { startsAt?: string; professionalName?: string }; to?: { startsAt?: string; professionalName?: string }; reason?: string };
                const detail =
                  e.type === "RESCHEDULED" && d.from?.startsAt && d.to?.startsAt
                    ? `${when(new Date(d.from.startsAt))}${d.from.professionalName ? ` (${d.from.professionalName})` : ""} → ${when(new Date(d.to.startsAt))}${d.to.professionalName ? ` (${d.to.professionalName})` : ""}`
                    : d.reason
                      ? `${a.cancelledReason}: ${d.reason}`
                      : null;
                return (
                  <li key={e.id} className="grid gap-0.5 border-l-2 border-brass/40 pl-3">
                    <span className="font-medium">{e.type === "UPDATED" && (e.data as { linked?: unknown } | null)?.linked === true ? a.events.LINKED : a.events[e.type]}</span>
                    {detail ? <span>{detail}</span> : null}
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(e.createdAt, appt.timezone)}
                      {e.actorName ? ` · ${a.by} ${e.actorName}` : ""}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
