import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TextAreaField } from "@/components/ui/form-fields";
import { Alert, PageHeader } from "@/components/ui/misc";
import { formatDate, formatMoney, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { canReschedule } from "@/server/modules/barbershop/appointments";
import { getAppointment, getBookingSetup } from "@/server/modules/barbershop/agenda-service";
import { formatTimeOfDay, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { requireBusiness } from "@/server/web/session";
import { findSlotsAction, rescheduleAppointmentAction, searchAgendaCustomersAction, updateAppointmentAction } from "../actions";
import { BookingForm, CustomerPicker } from "../booking-form";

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
  const start = utcToZoned(appt.startsAt, appt.timezone);
  const end = utcToZoned(appt.endsAt, appt.timezone);
  const editable = canReschedule(appt.status);
  const professionalName = setup.professionals.find((p) => p.id === appt.professionalId)?.name;
  const searchCustomers = can(b.actor, "customer:read", b.businessId) ? searchAgendaCustomersAction.bind(null, slug) : null;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={`${agendaHref}?fecha=${appt.date}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {a.backToAgenda}
        </Link>
      </div>
      <PageHeader title={`${a.appointmentTitle}: ${appt.customerName}`} actions={<Badge>{t.enums.appointmentStatus[appt.status]}</Badge>} />
      <Card>
        <CardContent className="grid gap-1 pt-6 text-sm">
          <p className="font-medium first-letter:uppercase">
            {formatDate(`${appt.date}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" }, "UTC")} · {formatTimeOfDay(start.minute)}–{formatTimeOfDay(end.minute)}
          </p>
          <p>
            {appt.serviceName} · {appt.durationMinutes} {t.barbershop.minutes} · {formatMoney(appt.priceCents, setup.currency)}
            {professionalName ? ` · ${professionalName}` : ""}
          </p>
          {appt.guestPhone ? <p className="text-muted-foreground">{appt.guestPhone}</p> : null}
          {appt.notes ? <p className="whitespace-pre-line text-muted-foreground">{appt.notes}</p> : null}
        </CardContent>
      </Card>

      {!editable ? (
        <Alert>{t.enums.appointmentStatus[appt.status]}</Alert>
      ) : (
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
                maxDate={setup.maxDate}
                agendaHref={agendaHref}
                excludeAppointmentId={appt.id}
                initial={{
                  serviceId: setup.services.some((s) => s.id === appt.serviceId) ? appt.serviceId : undefined,
                  professionalId: professionalName ? appt.professionalId : undefined,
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
    </div>
  );
}
