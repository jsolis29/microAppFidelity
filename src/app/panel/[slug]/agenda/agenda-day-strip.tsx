import Link from "next/link";
import { formatDate } from "@/i18n";
import { cn } from "@/lib/utils";
import { agendaHref, weekStartOf } from "@/server/modules/barbershop/agenda-week";
import { addDaysToDate } from "@/server/modules/barbershop/scheduling";

const fmt = (date: string, opts: Intl.DateTimeFormatOptions) => formatDate(`${date}T12:00:00Z`, opts, "UTC");

/**
 * Tira de días (solo móvil): los 7 días de la semana del día seleccionado, para saltar de fecha con el pulgar sin
 * abrir el calendario. Conserva el filtro de barberos. El día activo y hoy se resaltan.
 */
export function AgendaDayStrip({ base, date, today, barberos }: { base: string; date: string; today: string; barberos: string[] }) {
  const start = weekStartOf(date);
  const days = Array.from({ length: 7 }, (_, i) => addDaysToDate(start, i));
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1 md:hidden" role="group" aria-label={fmt(date, { month: "long", year: "numeric" })}>
      {days.map((d) => {
        const selected = d === date;
        const isToday = d === today;
        return (
          <Link
            key={d}
            href={agendaHref(base, { vista: "dia", fecha: d, barberos })}
            aria-current={selected ? "date" : undefined}
            className={cn(
              "flex min-w-[2.75rem] flex-1 flex-col items-center gap-0.5 rounded-lg border px-1.5 py-1.5 transition-colors",
              selected ? "border-primary bg-primary text-primary-foreground" : isToday ? "border-brass bg-brass-soft text-foreground" : "border-border bg-surface text-foreground hover:bg-muted",
            )}
          >
            <span className={cn("text-[10px] font-semibold uppercase tracking-wide", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>{fmt(d, { weekday: "short" })}</span>
            <span className="type-title text-base tabular-nums">{fmt(d, { day: "numeric" })}</span>
          </Link>
        );
      })}
    </div>
  );
}
