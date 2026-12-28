import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, ChartColumn, ChevronLeft, ChevronRight, DoorOpen, Plus } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge, StatusText } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label } from "@/components/ui/input";
import { Alert, EmptyState, PageHeader } from "@/components/ui/misc";
import { formatDate, formatMoney, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { isActiveAppointment } from "@/server/modules/barbershop/appointments";
import { getAgendaDay, getAgendaWeek } from "@/server/modules/barbershop/agenda-service";
import { agendaHref, parseAgendaView, readProfessionalFilter } from "@/server/modules/barbershop/agenda-week";
import { agendaFilterParam, isMyAppointmentsFilter, wantsAllProfessionals } from "@/server/modules/barbershop/links";
import { addDaysToDate, formatTimeOfDay, parseLocalDate, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { requireBusiness } from "@/server/web/session";
import { cancelAppointmentAction, completeAppointmentAction, confirmAppointmentAction, markNoShowAction, stampAppointmentAction } from "./actions";
import { AgendaDayStrip } from "./agenda-day-strip";
import { AgendaFab } from "./agenda-fab";
import { AgendaFilter, AgendaViewSwitch } from "./agenda-filter";
import { AgendaAutoRefresh } from "./auto-refresh";
import { DayGrid, type GridAppointment, type GridProfessional } from "./day-grid";
import { AgendaDateNav } from "./filter-controls";
import { MobileCollapse } from "./mobile-collapse";
import { STATUS_TONE } from "./status-tone";
import { WeekView } from "./week-view";

export const metadata = { title: "Agenda" };

const a = t.agenda;

function asNotFound(e: unknown): never {
  if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
  throw e;
}

/** Resumen corto del filtro de barberos para el botón colapsable en móvil. */
function filterSummary(selectedIds: string[], total: number, myProfessionalId: string | null) {
  if (isMyAppointmentsFilter(selectedIds, myProfessionalId)) return a.myAppointments;
  if (selectedIds.length === 0) return a.allShort;
  return `${selectedIds.length}/${total}`;
}

/** Enlace para crear una cita en una fecha (con el barbero elegido si hay uno). */
function newHref(base: string, date: string, one?: string) {
  return `${base}/nueva?fecha=${date}${one ? `&barbero=${one}` : ""}`;
}

/**
 * Agenda: vista de semana (por defecto) o de día (`?vista=dia`, donde están las acciones de cada cita), misma ruta
 * para que el filtro (`?barbero=<id>&barbero=<id>`) y la fecha se conserven al cambiar de vista.
 */
export default async function AgendaPage({ params, searchParams }: PageProps<"/panel/[slug]/agenda">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const fecha = typeof sp.fecha === "string" && parseLocalDate(sp.fecha) ? sp.fecha : undefined;
  const requested = readProfessionalFilter(sp.barbero);
  // INC-14: `barbero=todos` pide "Todos" a quien abre por defecto en "Mis citas" (EMPLOYEE con barbero vinculado).
  const explicitAll = wantsAllProfessionals(sp.barbero);
  const canManage = can(b.actor, "appointment:manage", b.businessId);
  const base = `/panel/${slug}/agenda`;

  if (parseAgendaView(sp.vista) === "semana") {
    const week = await getAgendaWeek(b.actor, b.businessId, { date: fecha, professionalIds: requested, explicitAll }).catch(asNotFound);
    const barberos = agendaFilterParam(week.selectedIds, week.defaultMine);
    const one = week.selectedIds.length === 1 ? week.selectedIds[0] : undefined;
    const selectedDate = fecha ?? week.today;
    const newDate = week.today > week.weekStart ? week.today : week.weekStart;
    return (
      <div className={`grid gap-6 ${canManage ? "pb-20 md:pb-0" : ""}`}>
        <AgendaAutoRefresh slug={slug} input={{ view: "semana", date: selectedDate, professionalIds: requested, explicitAll }} />
        <PageHeader
          title={a.title}
          description={a.weekDescription}
          actions={<AgendaActions base={base} canManage={canManage} newDate={newDate} one={one} from={week.weekStart} to={week.weekEnd} />}
        />
        {canManage ? <AgendaFab href={newHref(base, newDate, one)} /> : null}
        {!canManage ? <Alert>{a.readOnly}</Alert> : null}
        <Card>
          <CardContent className="flex flex-col gap-4 pt-6 lg:flex-row lg:flex-wrap lg:items-start lg:gap-6">
            <AgendaViewSwitch base={base} vista="semana" fecha={selectedDate} barberos={barberos} />
            <AgendaDateNav base={base} vista="semana" fecha={selectedDate} barberos={barberos} />
            {week.options.length ? (
              <MobileCollapse label={a.professionalsFilter} summary={filterSummary(week.selectedIds, week.options.length, week.myProfessionalId)}>
                <AgendaFilter base={base} vista="semana" fecha={selectedDate} options={week.options} selectedIds={week.selectedIds} myProfessionalId={week.myProfessionalId} defaultMine={week.defaultMine} className="lg:flex-1" />
              </MobileCollapse>
            ) : null}
          </CardContent>
        </Card>
        {week.professionals.length === 0 ? <NoProfessionals slug={slug} /> : <WeekView base={base} week={week} barberos={barberos} slug={slug} canManage={canManage} />}
      </div>
    );
  }

  const day = await getAgendaDay(b.actor, b.businessId, { date: fecha, professionalIds: requested, explicitAll }).catch(asNotFound);
  const barberos = agendaFilterParam(day.selectedIds, day.defaultMine);
  const one = day.selectedIds.length === 1 ? day.selectedIds[0] : undefined;
  const canStamp = can(b.actor, "stamp:create", b.businessId);
  const currency = day.currency;

  const href = (date: string) => agendaHref(base, { vista: "dia", fecha: date, barberos });
  const time = (d: Date) => formatTimeOfDay(utcToZoned(d, day.timezone).minute);
  const title = formatDate(`${day.date}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long", year: "numeric" }, "UTC");

  // Datos (serializables) para la rejilla por horas (escritorio). Minutos locales desde medianoche.
  const toMin = (d: Date) => utcToZoned(d, day.timezone).minute;
  const bounds: number[] = [];
  for (const p of day.professionals) for (const s of p.shifts) bounds.push(s.startMinute, s.endMinute);
  for (const x of day.appointments) {
    const sm = toMin(x.startsAt);
    bounds.push(sm, sm + x.durationMinutes);
  }
  let gridStart = bounds.length ? Math.min(...bounds) : 8 * 60;
  let gridEnd = bounds.length ? Math.max(...bounds) : 20 * 60;
  gridStart = Math.max(0, Math.floor(gridStart / 60) * 60);
  gridEnd = Math.min(24 * 60, Math.ceil(gridEnd / 60) * 60);
  if (gridEnd - gridStart < 120) gridEnd = Math.min(24 * 60, gridStart + 120);
  const nowMinute = day.date === day.today ? toMin(new Date()) : null;

  const gridProfessionals: GridProfessional[] = day.professionals.map((p, i) => ({
    id: p.id,
    name: p.name,
    active: p.active,
    colorKey: i,
    shifts: p.shifts.map((s) => ({ startMinute: s.startMinute, endMinute: s.endMinute })),
    timeOff: p.timeOff.map((o) => ({ startMinute: o.startsAt <= day.dayStart ? 0 : toMin(o.startsAt), endMinute: o.endsAt >= day.dayEnd ? 24 * 60 : toMin(o.endsAt) })),
  }));

  const gridAppointments: GridAppointment[] = day.appointments.map((x) => {
    const sm = toMin(x.startsAt);
    const em = Math.min(24 * 60, sm + x.durationMinutes);
    return {
      id: x.id,
      professionalId: x.professionalId,
      startMinute: sm,
      endMinute: em,
      startLabel: formatTimeOfDay(sm),
      endLabel: formatTimeOfDay(em),
      status: x.status,
      statusLabel: t.enums.appointmentStatus[x.status],
      serviceName: x.serviceName,
      durationLabel: `${x.durationMinutes} ${t.barbershop.minutes}`,
      customerName: x.customerName,
      customerPhone: x.customerPhone,
      priceLabel: x.priceCents !== null ? formatMoney(x.priceCents, currency) : null,
      notes: x.notes,
      cancelReason: x.cancelReason,
      isGuest: x.isGuest,
      isWalkIn: x.isWalkIn,
      bookedOnline: x.bookedOnline,
      recurring: x.recurring,
      attendanceVoided: x.attendanceVoided,
      stampStatus: x.stampStatus,
      stampProblem: x.stampProblem,
      stampWindowClosed: x.stampWindowClosed,
      canOfferStamp: x.canOfferStamp,
      completeProblem: x.completeProblem,
      noShowProblem: x.noShowProblem,
      completableFromLabel: formatTimeOfDay(toMin(x.completableFrom)),
      noShowFromLabel: formatTimeOfDay(toMin(x.noShowFrom)),
      startsAtISO: x.startsAt.toISOString(),
      active: isActiveAppointment(x.status),
    };
  });

  return (
    <div className={`grid gap-6 ${canManage ? "pb-20 md:pb-0" : ""}`}>
      <AgendaAutoRefresh slug={slug} input={{ view: "dia", date: day.date, professionalIds: requested, explicitAll }} />
      <PageHeader
        title={a.title}
        description={a.description}
        actions={<AgendaActions base={base} canManage={canManage} newDate={day.date < day.today ? day.today : day.date} one={one} from={day.date} to={day.date} />}
      />
      {canManage ? <AgendaFab href={newHref(base, day.date < day.today ? day.today : day.date, one)} /> : null}

      {!canManage ? <Alert>{a.readOnly}</Alert> : null}
      <Card>
        <CardContent className="grid gap-4 pt-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-start lg:gap-6">
            <AgendaViewSwitch base={base} vista="dia" fecha={day.date} barberos={barberos} />
            {/* La fecha exacta: en móvil se usa la tira de días de abajo. */}
            <div className="hidden md:contents">
              <AgendaDateNav base={base} vista="dia" fecha={day.date} barberos={barberos} />
            </div>
            {day.options.length ? (
              <MobileCollapse label={a.professionalsFilter} summary={filterSummary(day.selectedIds, day.options.length, day.myProfessionalId)}>
                <AgendaFilter base={base} vista="dia" fecha={day.date} options={day.options} selectedIds={day.selectedIds} myProfessionalId={day.myProfessionalId} defaultMine={day.defaultMine} className="lg:flex-1" />
              </MobileCollapse>
            ) : null}
          </div>
          {/* Navegación de día (escritorio): flechas + título. */}
          <div className="hidden items-center justify-between gap-2 md:flex">
            <Button asChild variant="outline" size="icon" className="size-11">
              <Link href={href(addDaysToDate(day.date, -1))} aria-label={a.previousDay}>
                <ChevronLeft className="size-4" />
              </Link>
            </Button>
            <div className="grid justify-items-center gap-1 text-center">
              <p className="type-title text-lg first-letter:uppercase">{title}</p>
              {day.date !== day.today ? (
                <Link href={href(day.today)} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brass underline underline-offset-4">
                  {a.today}
                </Link>
              ) : null}
            </div>
            <Button asChild variant="outline" size="icon" className="size-11">
              <Link href={href(addDaysToDate(day.date, 1))} aria-label={a.nextDay}>
                <ChevronRight className="size-4" />
              </Link>
            </Button>
          </div>
          {/* Navegación de día (móvil): título + tira de días. */}
          <div className="grid gap-2 md:hidden">
            <div className="flex items-center justify-center gap-2 text-center">
              <p className="type-title text-base first-letter:uppercase">{title}</p>
              {day.date !== day.today ? (
                <Link href={href(day.today)} className="inline-flex min-h-9 items-center px-1 text-sm font-semibold text-brass underline underline-offset-4">
                  {a.today}
                </Link>
              ) : null}
            </div>
            <AgendaDayStrip base={base} date={day.date} today={day.today} barberos={barberos} />
          </div>
        </CardContent>
      </Card>

      {day.professionals.length === 0 ? (
        <NoProfessionals slug={slug} />
      ) : (
        <>
          {/* Escritorio: rejilla por horas con panel de detalle. */}
          <div className="hidden md:block">
            <DayGrid
              slug={slug}
              base={base}
              timezone={day.timezone}
              date={day.date}
              canManage={canManage}
              canStamp={canStamp}
              startMinute={gridStart}
              endMinute={gridEnd}
              nowMinute={nowMinute}
              professionals={gridProfessionals}
              appointments={gridAppointments}
            />
          </div>

          {/* Móvil: lista por profesional (o estado vacío si no hay ninguna cita en el día). */}
          <div className="grid gap-6 md:hidden">
            {day.appointments.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="size-6" />}
                title={a.emptyDayTitle}
                description={canManage ? a.emptyDayHint : undefined}
                action={
                  canManage ? (
                    <Button asChild>
                      <Link href={newHref(base, day.date < day.today ? day.today : day.date, one)}>
                        <Plus className="size-4" /> {a.newAppointment}
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              day.professionals.map((p) => {
          const list = day.appointments.filter((x) => x.professionalId === p.id);
          return (
            <Card key={p.id}>
              <CardHeader className="pb-4">
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {p.name}
                  {!p.active ? <Badge>{a.inactiveProfessional}</Badge> : null}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {p.shifts.length ? p.shifts.map((s) => `${formatTimeOfDay(s.startMinute)}–${formatTimeOfDay(s.endMinute)}`).join(" · ") : a.doesNotWork}
                  {p.timeOff.length ? ` · ${a.timeOff}: ${p.timeOff.map((o) => `${o.startsAt <= day.dayStart ? "00:00" : time(o.startsAt)}–${o.endsAt >= day.dayEnd ? "24:00" : time(o.endsAt)}`).join(", ")}` : ""}
                </p>
              </CardHeader>
              <CardContent className={list.length === 0 ? undefined : "p-0"}>
                {list.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{a.noAppointments}</p>
                ) : (
                  <ul className="divide-y divide-divider border-t border-divider">
                    {list.map((x) => {
                      const active = isActiveAppointment(x.status);
                      const expected = { expectedStatus: x.status, expectedStartsAt: x.startsAt.toISOString() };
                      const summary = `${time(x.startsAt)} · ${x.serviceName} · ${x.customerName}`;
                      const canComplete = x.completeProblem === null;
                      const canNoShow = x.noShowProblem === null;
                      const showComplete = active || x.status === "NO_SHOW";
                      // Por qué un botón está deshabilitado (solo los motivos de tiempo; los de estado no se muestran).
                      const hints = [
                        showComplete && x.completeProblem === "TOO_EARLY" ? a.completeFrom.replace("{t}", time(x.completableFrom)) : null,
                        showComplete && x.completeProblem === "TOO_LATE" ? a.completeTooLate : null,
                        active && x.noShowProblem === "TOO_EARLY" ? a.noShowFromHint.replace("{t}", time(x.noShowFrom)) : null,
                        x.stampStatus === "DENIED" && x.stampProblem ? x.stampProblem : null,
                        x.stampWindowClosed ? a.stampWindowClosed : null,
                      ].filter(Boolean);
                      return (
                        <li key={x.id} className={`grid gap-3 px-5 py-4 ${x.status === "CANCELLED" || x.attendanceVoided ? "opacity-60" : ""}`}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="tabular-nums">
                                <span className="type-title text-[17px]">
                                  {time(x.startsAt)}–{time(x.endsAt)}
                                </span>{" "}
                                <span className="text-muted-foreground">·</span> <span className="font-medium">{x.serviceName}</span>
                              </p>
                              <p className="mt-0.5 text-[15px] font-semibold">
                                {x.customerName}
                                {x.customerPhone ? <span className="font-normal text-muted-foreground"> · {x.customerPhone}</span> : null}
                                {x.isGuest ? <Badge className="ml-2">{a.guest}</Badge> : null}
                                {x.isWalkIn ? <Badge className="ml-2">{a.walkInBadge}</Badge> : null}
                                {x.bookedOnline ? <Badge className="ml-2">{a.onlineBadge}</Badge> : null}
                                {x.recurring ? <Badge className="ml-2">{a.series.badge}</Badge> : null}
                              </p>
                              {x.priceCents !== null ? <p className="text-xs text-muted-foreground">{formatMoney(x.priceCents, currency)}</p> : null}
                              {x.notes ? <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{x.notes}</p> : null}
                              {x.cancelReason ? (
                                <p className="mt-1 text-sm text-muted-foreground">
                                  {a.cancelledReason}: {x.cancelReason}
                                </p>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <StatusText tone={STATUS_TONE[x.status]}>{t.enums.appointmentStatus[x.status]}</StatusText>
                              {x.attendanceVoided ? <Badge tone="danger">{a.attendanceVoided}</Badge> : null}
                              {x.stampStatus === "GRANTED" ? <Badge tone="success">{a.stampGrantedBadge}</Badge> : null}
                              {x.stampStatus === "DENIED" ? (
                                <Badge tone="warning" title={x.stampProblem ?? undefined}>
                                  {a.stampDeniedBadge}
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          {canManage ? (
                            <div className="grid gap-1">
                              <div className="flex flex-wrap gap-2">
                                {x.status === "PENDING" ? (
                                  <ConfirmAction
                                    action={confirmAppointmentAction.bind(null, slug, x.id, expected)}
                                    title={a.confirmTitle}
                                    description={summary}
                                    confirmLabel={a.confirm}
                                    successMessage={a.confirmed}
                                    variant="outline"
                                  >
                                    {a.confirm}
                                  </ConfirmAction>
                                ) : null}
                                {showComplete ? (
                                  canComplete ? (
                                    <ConfirmAction
                                      action={completeAppointmentAction.bind(null, slug, x.id, expected)}
                                      title={a.completeTitle}
                                      description={summary}
                                      confirmLabel={a.complete}
                                      successMessage={a.completedToast}
                                      variant="default"
                                    >
                                      {a.complete}
                                    </ConfirmAction>
                                  ) : (
                                    <Button size="sm" disabled aria-describedby={`hint-${x.id}`}>
                                      {a.complete}
                                    </Button>
                                  )
                                ) : null}
                                {active ? (
                                  canNoShow ? (
                                    <ConfirmAction
                                      action={markNoShowAction.bind(null, slug, x.id, expected)}
                                      title={a.noShowTitle}
                                      description={`${summary}. ${a.noShowDescription}`}
                                      confirmLabel={a.noShow}
                                      successMessage={a.noShowMarked}
                                    >
                                      {a.noShow}
                                    </ConfirmAction>
                                  ) : (
                                    <Button size="sm" variant="outline" disabled aria-describedby={`hint-${x.id}`}>
                                      {a.noShow}
                                    </Button>
                                  )
                                ) : null}
                                {x.canOfferStamp && canStamp ? (
                                  <ActionForm action={stampAppointmentAction.bind(null, slug, x.id)} successMessage={a.stampGranted}>
                                    <SubmitButton size="sm" pendingText={a.giveStamp}>
                                      {a.giveStamp}
                                    </SubmitButton>
                                  </ActionForm>
                                ) : null}
                                <Button asChild variant="ghost" size="sm">
                                  <Link href={`${base}/${x.id}`}>{active ? a.manage : a.view}</Link>
                                </Button>
                                {active ? (
                                  <ConfirmAction
                                    action={cancelAppointmentAction.bind(null, slug, x.id, expected)}
                                    title={a.cancelTitle}
                                    description={a.cancelDescription}
                                    confirmLabel={a.cancel}
                                    successMessage={a.cancelled}
                                    variant="ghost"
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
                                ) : null}
                              </div>
                              {hints.length ? (
                                <p id={`hint-${x.id}`} className="text-xs text-muted-foreground">
                                  {hints.join(" · ")}
                                </p>
                              ) : null}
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
          </div>
        </>
      )}
    </div>
  );
}

/** Acciones de la cabecera. Nueva cita, llegada sin cita e indicadores reciben el barbero solo si hay uno elegido. */
function AgendaActions({ base, canManage, newDate, one, from, to }: { base: string; canManage: boolean; newDate: string; one?: string; from: string; to: string }) {
  const q = one ? `&barbero=${one}` : "";
  return (
    <div className="flex flex-wrap gap-2">
      {canManage ? (
        <>
          <Button asChild>
            <Link href={`${base}/nueva?fecha=${newDate}${q}`}>
              <Plus className="size-4" /> {a.newAppointment}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`${base}/sin-cita${one ? `?barbero=${one}` : ""}`}>
              <DoorOpen className="size-4" /> {a.walkIn}
            </Link>
          </Button>
        </>
      ) : null}
      <Button asChild variant="outline">
        <Link href={`${base}/indicadores?desde=${from}&hasta=${to}${q}`}>
          <ChartColumn className="size-4" /> {t.agendaStats.link}
        </Link>
      </Button>
    </div>
  );
}

function NoProfessionals({ slug }: { slug: string }) {
  return (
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
  );
}
