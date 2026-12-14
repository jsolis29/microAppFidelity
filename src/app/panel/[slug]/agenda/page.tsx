import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label, Select } from "@/components/ui/input";
import { Alert, EmptyState, PageHeader } from "@/components/ui/misc";
import { formatDate, formatMoney, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { isActiveAppointment } from "@/server/modules/barbershop/appointments";
import { getAgendaDay } from "@/server/modules/barbershop/agenda-service";
import { addDaysToDate, formatTimeOfDay, parseLocalDate, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { requireBusiness } from "@/server/web/session";
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { cancelAppointmentAction, confirmAppointmentAction } from "./actions";

export const metadata = { title: "Agenda" };

const a = t.agenda;

const STATUS_TONE: Record<AppointmentStatus, "warning" | "success" | "neutral" | "info" | "danger"> = {
  PENDING: "warning",
  CONFIRMED: "success",
  COMPLETED: "info",
  CANCELLED: "neutral",
  NO_SHOW: "danger",
};

function asNotFound(e: unknown): never {
  if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
  throw e;
}

export default async function AgendaPage({ params, searchParams }: PageProps<"/panel/[slug]/agenda">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const fecha = typeof sp.fecha === "string" && parseLocalDate(sp.fecha) ? sp.fecha : undefined;
  const barbero = typeof sp.barbero === "string" && /^[0-9a-f-]{36}$/i.test(sp.barbero) ? sp.barbero : undefined;
  const day = await getAgendaDay(b.actor, b.businessId, { date: fecha, professionalId: barbero }).catch(asNotFound);
  const all = barbero ? await getAgendaDay(b.actor, b.businessId, { date: day.date }).catch(asNotFound) : day;
  const canManage = can(b.actor, "appointment:manage", b.businessId);
  const currency = day.currency;

  const base = `/panel/${slug}/agenda`;
  const href = (date: string) => `${base}?fecha=${date}${barbero ? `&barbero=${barbero}` : ""}`;
  const time = (d: Date) => formatTimeOfDay(utcToZoned(d, day.timezone).minute);
  const title = formatDate(`${day.date}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long", year: "numeric" }, "UTC");

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title={a.title}
        description={a.description}
        actions={
          canManage ? (
            <Button asChild>
              <Link href={`${base}/nueva?fecha=${day.date < day.today ? day.today : day.date}${barbero ? `&barbero=${barbero}` : ""}`}>
                <Plus className="size-4" /> {a.newAppointment}
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        <CardContent className="grid gap-3 pt-6">
          <div className="flex items-center justify-between gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={href(addDaysToDate(day.date, -1))} aria-label={a.previousDay}>
                <ChevronLeft className="size-4" />
              </Link>
            </Button>
            <p className="text-center font-medium first-letter:uppercase">{title}</p>
            <Button asChild variant="outline" size="sm">
              <Link href={href(addDaysToDate(day.date, 1))} aria-label={a.nextDay}>
                <ChevronRight className="size-4" />
              </Link>
            </Button>
          </div>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="agenda-fecha">{t.barbershop.date}</Label>
              <Input id="agenda-fecha" type="date" name="fecha" defaultValue={day.date} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="agenda-barbero">{t.barbershop.professional}</Label>
              <Select id="agenda-barbero" name="barbero" defaultValue={barbero ?? ""}>
                <option value="">{a.allProfessionals}</option>
                {all.professionals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="outline">
              {a.filter}
            </Button>
            {day.date !== day.today ? (
              <Button asChild variant="ghost">
                <Link href={href(day.today)}>{a.today}</Link>
              </Button>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {day.professionals.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="size-6" />}
          title={a.noProfessionals}
          description={a.setupCatalog}
          action={
            <Button asChild variant="outline">
              <Link href={`/panel/${slug}/barberia`}>{a.goToBarbershop}</Link>
            </Button>
          }
        />
      ) : (
        day.professionals.map((p) => {
          const list = day.appointments.filter((x) => x.professionalId === p.id);
          return (
            <Card key={p.id}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {p.name}
                  {!p.active ? <Badge>{a.inactiveProfessional}</Badge> : null}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {p.shifts.length ? p.shifts.map((s) => `${formatTimeOfDay(s.startMinute)}–${formatTimeOfDay(s.endMinute)}`).join(" · ") : a.doesNotWork}
                  {p.timeOff.length ? ` · ${a.timeOff}: ${p.timeOff.map((o) => `${o.startsAt <= day.dayStart ? "00:00" : time(o.startsAt)}–${o.endsAt >= day.dayEnd ? "24:00" : time(o.endsAt)}`).join(", ")}` : ""}
                </p>
              </CardHeader>
              <CardContent>
                {list.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{a.noAppointments}</p>
                ) : (
                  <ul className="divide-y">
                    {list.map((x) => {
                      const active = isActiveAppointment(x.status);
                      return (
                        <li key={x.id} className={`grid gap-2 py-3 ${active ? "" : "opacity-60"}`}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium tabular-nums">
                                {time(x.startsAt)}–{time(x.endsAt)} · {x.serviceName}
                              </p>
                              <p className="text-sm">
                                {x.customerName}
                                {x.customerPhone ? <span className="text-muted-foreground"> · {x.customerPhone}</span> : null}
                                {x.isGuest ? <Badge className="ml-2">{a.guest}</Badge> : null}
                              </p>
                              <p className="text-xs text-muted-foreground">{formatMoney(x.priceCents, currency)}</p>
                              {x.notes ? <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{x.notes}</p> : null}
                              {x.cancelReason ? (
                                <p className="mt-1 text-sm text-muted-foreground">
                                  {a.cancelledReason}: {x.cancelReason}
                                </p>
                              ) : null}
                            </div>
                            <Badge tone={STATUS_TONE[x.status]}>{t.enums.appointmentStatus[x.status]}</Badge>
                          </div>
                          {canManage && active ? (
                            <div className="flex flex-wrap gap-2">
                              {x.status === "PENDING" ? (
                                <ConfirmAction
                                  action={confirmAppointmentAction.bind(null, slug, x.id)}
                                  title={a.confirmTitle}
                                  description={`${time(x.startsAt)} · ${x.serviceName} · ${x.customerName}`}
                                  confirmLabel={a.confirm}
                                  successMessage={a.confirmed}
                                  variant="default"
                                >
                                  {a.confirm}
                                </ConfirmAction>
                              ) : null}
                              <Button asChild variant="outline" size="sm">
                                <Link href={`${base}/${x.id}`}>{a.manage}</Link>
                              </Button>
                              <ConfirmAction
                                action={cancelAppointmentAction.bind(null, slug, x.id)}
                                title={a.cancelTitle}
                                description={a.cancelDescription}
                                confirmLabel={a.cancel}
                                successMessage={a.cancelled}
                                danger
                                extra={
                                  <div className="grid gap-1.5">
                                    <Label htmlFor={`reason-${x.id}`}>{a.cancelReason}</Label>
                                    <Input id={`reason-${x.id}`} name="reason" maxLength={200} />
                                  </div>
                                }
                              >
                                {a.cancel}
                              </ConfirmAction>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
      {!canManage ? <Alert>{a.readOnly}</Alert> : null}
    </div>
  );
}
