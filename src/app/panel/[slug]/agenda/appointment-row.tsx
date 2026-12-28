import Link from "next/link";
import { Check, X } from "lucide-react";
import { Badge, StatusText } from "@/components/ui/badge";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label } from "@/components/ui/input";
import { t } from "@/i18n";
import type { getAgendaWeek } from "@/server/modules/barbershop/agenda-service";
import { isActiveAppointment } from "@/server/modules/barbershop/appointments";
import { formatTimeOfDay, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { cancelAppointmentAction, confirmAppointmentAction } from "./actions";
import { STATUS_TONE } from "./status-tone";

const a = t.agenda;

export type WeekAppointment = Awaited<ReturnType<typeof getAgendaWeek>>["days"][number]["appointments"][number];

/**
 * Una cita en la vista Semana (fila de la lista por día). Compartida por el render de servidor (otros días)
 * y por el cliente (columna de hoy, que la re-renderiza para el marcador de "ahora"). No usa APIs de servidor.
 */
export function AppointmentRow({ x, base, slug, timezone, showBarber, canManage, past }: { x: WeekAppointment; base: string; slug: string; timezone: string; showBarber: boolean; canManage: boolean; past?: boolean }) {
  const time = (d: Date) => formatTimeOfDay(utcToZoned(d, timezone).minute);
  const dim = x.status === "CANCELLED" || x.attendanceVoided;
  const active = isActiveAppointment(x.status);
  const expected = { expectedStatus: x.status, expectedStartsAt: x.startsAt.toISOString() };
  const summary = `${time(x.startsAt)} · ${x.serviceName} · ${x.customerFirstName}`;

  return (
    <li data-cancelled={x.status === "CANCELLED" ? "true" : undefined} className={past && !dim ? "opacity-60" : undefined}>
      <Link href={`${base}/${x.id}`} className={`grid min-h-11 gap-0.5 px-2.5 pt-2 text-sm hover:bg-muted ${dim ? "opacity-60" : ""}`}>
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className={`type-title text-base tabular-nums ${x.status === "CANCELLED" ? "line-through" : ""}`}>{time(x.startsAt)}</span>
          <span className="min-w-0 break-words font-semibold">{x.customerFirstName}</span>
        </span>
        <span className={`break-words text-xs text-muted-foreground ${x.status === "CANCELLED" ? "line-through" : ""}`}>
          {x.serviceName}
          {showBarber ? ` · ${x.professionalName}` : ""}
        </span>
      </Link>
      {/* Estado y acciones en la misma fila: estado a la izquierda, íconos de confirmar/cancelar a la derecha. */}
      <div className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 pb-2 pt-1 ${dim ? "opacity-60" : ""}`}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusText tone={STATUS_TONE[x.status]}>{t.enums.appointmentStatus[x.status]}</StatusText>
          {x.isWalkIn ? <Badge>{a.walkInBadge}</Badge> : null}
          {x.attendanceVoided ? <Badge tone="danger">{a.attendanceVoided}</Badge> : null}
        </span>
        {canManage && active ? (
          <span className="flex shrink-0 items-center gap-1">
            {x.status === "PENDING" ? (
              <ConfirmAction
                action={confirmAppointmentAction.bind(null, slug, x.id, expected)}
                title={a.confirmTitle}
                description={summary}
                confirmLabel={a.confirm}
                successMessage={a.confirmed}
                variant="ghost"
                size="icon"
                triggerLabel={a.confirm}
                triggerClassName="size-9 text-success"
              >
                <Check className="size-4" />
              </ConfirmAction>
            ) : null}
            <ConfirmAction
              action={cancelAppointmentAction.bind(null, slug, x.id, expected)}
              title={a.cancelTitle}
              description={a.cancelDescription}
              confirmLabel={a.cancel}
              successMessage={a.cancelled}
              variant="ghost"
              size="icon"
              danger
              triggerLabel={a.cancel}
              triggerClassName="size-9 text-danger"
              extra={
                <div className="grid gap-1.5">
                  <Label htmlFor={`wreason-${x.id}`}>{a.cancelReason}</Label>
                  <Input id={`wreason-${x.id}`} name="reason" maxLength={200} />
                </div>
              }
            >
              <X className="size-4" />
            </ConfirmAction>
          </span>
        ) : null}
      </div>
    </li>
  );
}
