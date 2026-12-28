import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate, t } from "@/i18n";
import { agendaHref } from "@/server/modules/barbershop/agenda-week";
import type { getAgendaWeek } from "@/server/modules/barbershop/agenda-service";
import { addDaysToDate } from "@/server/modules/barbershop/scheduling";
import { AppointmentRow } from "./appointment-row";
import { ScrollToNow } from "./scroll-to-now";
import { WeekCancelledToggle } from "./week-cancelled-toggle";
import { WeekToday } from "./week-today";

const a = t.agenda;

const NOW_ID = "agenda-now";

type Week = Awaited<ReturnType<typeof getAgendaWeek>>;

/** Fecha de calendario → texto (se formatea al mediodía UTC para que la zona no cambie el día). */
const fmt = (date: string, opts: Intl.DateTimeFormatOptions) => formatDate(`${date}T12:00:00Z`, opts, "UTC");

function weekTitle(start: string, end: string) {
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const sameMonth = sameYear && start.slice(5, 7) === end.slice(5, 7);
  if (sameMonth) return `${Number(start.slice(8))}–${fmt(end, { day: "numeric", month: "long", year: "numeric" })}`;
  return `${fmt(start, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) })} – ${fmt(end, { day: "numeric", month: "long", year: "numeric" })}`;
}

/**
 * Vista semanal (INC-12). Lista vertical agrupada por día hasta `lg`; desde `lg` una rejilla de 7 columnas (en `md` cada columna quedaba muy angosta).
 * Cada cita abre su detalle; con permiso de gestión, las citas activas traen dos íconos para confirmar o cancelar sin salir de la semana.
 * La columna de hoy ([[WeekToday]]) se renderiza en cliente para el marcador de "Ahora" que se mueve solo.
 */
export function WeekView({ base, week, barberos, slug, canManage }: { base: string; week: Week; barberos: string[]; slug: string; canManage: boolean }) {
  const nav = (fecha: string) => agendaHref(base, { vista: "semana", fecha, barberos });
  const isCurrentWeek = week.today >= week.weekStart && week.today <= week.weekEnd;
  const showBarber = week.professionals.length !== 1;
  // Nivel de ocupación: barra relativa al día más cargado de la semana (no es capacidad real, es comparación visual).
  const maxCount = Math.max(1, ...week.days.map((d) => d.count));
  const cancelledCount = week.days.reduce((n, d) => n + d.appointments.filter((x) => x.status === "CANCELLED").length, 0);

  return (
    <section aria-labelledby="week-title" className="grid gap-3">
      <ScrollToNow targetId={NOW_ID} />
      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="outline" size="icon" className="size-11">
          <Link href={nav(addDaysToDate(week.weekStart, -7))} aria-label={a.previousWeek}>
            <ChevronLeft className="size-4" />
          </Link>
        </Button>
        <div className="grid justify-items-center gap-1 text-center">
          <h2 id="week-title" className="type-title text-lg">
            {weekTitle(week.weekStart, week.weekEnd)}
          </h2>
          {!isCurrentWeek ? (
            <Link href={nav(week.today)} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brass underline underline-offset-4">
              {a.thisWeek}
            </Link>
          ) : null}
        </div>
        <Button asChild variant="outline" size="icon" className="size-11">
          <Link href={nav(addDaysToDate(week.weekStart, 7))} aria-label={a.nextWeek}>
            <ChevronRight className="size-4" />
          </Link>
        </Button>
      </div>

      <WeekCancelledToggle cancelledCount={cancelledCount}>
        <ol className="grid gap-3 lg:grid-cols-7 lg:gap-2">
          {week.days.map((day) => {
            const label = fmt(day.date, { weekday: "long", day: "numeric", month: "long" });
            const count = day.count === 1 ? a.countOne : a.countMany.replace("{n}", String(day.count));
            return (
              <li key={day.date} className={`flex min-w-0 flex-col rounded-lg border bg-surface ${day.isToday ? "border-brass ring-1 ring-brass" : "border-border"}`}>
                <Link
                  href={agendaHref(base, { vista: "dia", fecha: day.date, barberos })}
                  aria-label={`${a.openDay}: ${day.isToday ? `${a.todayBadge}, ` : ""}${label}, ${count}`}
                  aria-current={day.isToday ? "date" : undefined}
                  className={`flex min-h-11 items-center justify-between gap-2 rounded-t-lg border-b border-divider px-3 py-2 hover:bg-muted lg:flex-col lg:items-start lg:gap-0.5 lg:px-2 ${day.isToday ? "bg-brass-soft" : ""}`}
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="type-title text-base first-letter:uppercase lg:hidden">{label}</span>
                    <span className="type-title hidden text-base first-letter:uppercase lg:inline">{fmt(day.date, { weekday: "short", day: "numeric" })}</span>
                    {day.isToday ? <Badge className="bg-primary text-brass-light ring-primary">{a.todayBadge}</Badge> : null}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count}</span>
                </Link>
                {!day.closed ? (
                  <div className="px-3 pt-2 lg:px-2" title={a.occupancyLabel.replace("{n}", count)}>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="presentation">
                      <div className="h-full rounded-full bg-brass/70" style={{ width: `${day.count === 0 ? 0 : Math.round((day.count / maxCount) * 100)}%` }} />
                    </div>
                  </div>
                ) : null}
                <div className="grid gap-2 p-3 lg:p-2">
                  {day.closed ? (
                    day.count > 0 ? (
                      <Badge tone="warning" className="w-fit">
                        {(day.count === 1 ? a.closedWithAppointmentsOne : a.closedWithAppointments).replace("{n}", String(day.count))}
                      </Badge>
                    ) : (
                      <Badge className="w-fit">{a.closedDay}</Badge>
                    )
                  ) : day.off.length ? (
                    <p className="text-xs text-muted-foreground">{a.offList.replace("{names}", day.off.map((o) => o.name).join(", "))}</p>
                  ) : null}
                  {day.isToday ? (
                    <WeekToday appointments={day.appointments} base={base} slug={slug} timezone={week.timezone} showBarber={showBarber} canManage={canManage} nowId={NOW_ID} />
                  ) : day.appointments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{a.noAppointments}</p>
                  ) : (
                    <ul className="divide-y divide-divider overflow-hidden rounded-md border border-border">
                      {day.appointments.map((x) => (
                        <AppointmentRow key={x.id} x={x} base={base} slug={slug} timezone={week.timezone} showBarber={showBarber} canManage={canManage} />
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </WeekCancelledToggle>
    </section>
  );
}
