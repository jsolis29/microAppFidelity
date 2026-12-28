"use client";

import * as React from "react";
import { t } from "@/i18n";
import { AppointmentRow, type WeekAppointment } from "./appointment-row";

const a = t.agenda;

/**
 * Columna de HOY en la vista Semana. Se renderiza en cliente para que el marcador de "Ahora" se mueva solo:
 * cada medio minuto recalcula qué citas ya pasaron y reubica el marcador entre la última pasada y la próxima.
 */
export function WeekToday({
  appointments,
  base,
  slug,
  timezone,
  showBarber,
  canManage,
  nowId,
}: {
  appointments: WeekAppointment[];
  base: string;
  slug: string;
  timezone: string;
  showBarber: boolean;
  canManage: boolean;
  nowId: string;
}) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const markerBody = (
    <>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />
      <span aria-hidden className="h-px flex-1 bg-danger/50" />
      <span className="shrink-0 rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-white">{a.grid.now}</span>
    </>
  );
  const markerLi = (
    <li id={nowId} aria-hidden className="flex items-center gap-2 bg-surface px-2.5 py-1.5">
      {markerBody}
    </li>
  );

  if (appointments.length === 0) {
    return (
      <>
        <div id={nowId} className="flex items-center gap-2 py-1">
          {markerBody}
        </div>
        <p className="text-sm text-muted-foreground">{a.noAppointments}</p>
      </>
    );
  }

  // Primera cita que aún no empieza; -1 = todas ya pasaron (marcador al final).
  const upcomingIdx = appointments.findIndex((x) => x.startsAt >= now);

  return (
    <ul className="divide-y divide-divider overflow-hidden rounded-md border border-border">
      {upcomingIdx === 0 ? markerLi : null}
      {appointments.map((x, idx) => (
        <React.Fragment key={x.id}>
          <AppointmentRow x={x} base={base} slug={slug} timezone={timezone} showBarber={showBarber} canManage={canManage} past={x.startsAt < now} />
          {upcomingIdx === idx + 1 ? markerLi : null}
        </React.Fragment>
      ))}
      {upcomingIdx === -1 ? markerLi : null}
    </ul>
  );
}
