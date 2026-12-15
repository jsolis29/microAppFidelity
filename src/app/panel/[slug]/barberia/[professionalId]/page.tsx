import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { TextField } from "@/components/ui/form-fields";
import { Input, Label, Select } from "@/components/ui/input";
import { Alert, PageHeader, GroupedList } from "@/components/ui/misc";
import { formatDate, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { formatTimeOfDay, todayIn, utcToZoned } from "@/server/modules/barbershop/scheduling";
import { getAvailability, getProfessionalSchedule } from "@/server/modules/barbershop/scheduling-service";
import { requireBusiness } from "@/server/web/session";
import { addTimeOffAction, removeTimeOffAction, replaceWeeklyScheduleAction } from "../actions";
import { ScheduleEditor } from "./schedule-editor";

export const metadata = { title: "Horario del profesional" };

const s = t.barbershop;

function asNotFound(e: unknown): never {
  if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
  throw e;
}

/** "lun 14 dic 2026" o "lun 14 dic 2026, 13:00" según sea día completo o no, en la zona del negocio. */
function describeTimeOff(startsAt: Date, endsAt: Date, timezone: string) {
  const a = utcToZoned(startsAt, timezone);
  const b = utcToZoned(endsAt, timezone);
  const fullDays = a.minute === 0 && b.minute === 0;
  const day = (d: Date) => formatDate(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" }, timezone);
  if (fullDays) {
    const lastDay = new Date(endsAt.getTime() - 60_000);
    const first = day(startsAt);
    const last = day(lastDay);
    return `${first === last ? first : `${first} – ${last}`} · ${s.allDay}`;
  }
  return `${day(startsAt)} ${formatTimeOfDay(a.minute)} – ${a.date === b.date ? "" : `${day(endsAt)} `}${formatTimeOfDay(b.minute)}`;
}

export default async function ProfessionalSchedulePage({
  params,
  searchParams,
}: PageProps<"/panel/[slug]/barberia/[professionalId]">) {
  const { slug, professionalId } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const data = await getProfessionalSchedule(b.actor, b.businessId, professionalId).catch(asNotFound);
  const canManage = can(b.actor, "schedule:manage", b.businessId);
  const { professional, timezone, shifts, timeOff, services } = data;

  const today = todayIn(timezone);
  const date = typeof sp.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.fecha) ? sp.fecha : today;
  const serviceId = typeof sp.servicio === "string" && services.some((x) => x.id === sp.servicio) ? sp.servicio : services[0]?.id;
  const availability = serviceId
    ? await getAvailability(b.actor, b.businessId, { professionalId, serviceId, date }).catch((e) => {
        if (e instanceof AppError && e.code === "VALIDATION") return null;
        throw e;
      })
    : null;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={`/panel/${slug}/barberia`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" /> {s.backToBarbershop}
        </Link>
      </div>
      <PageHeader
        title={`${s.schedule}: ${professional.name}`}
        actions={<Badge tone={professional.active ? "success" : "neutral"}>{professional.active ? s.active : s.inactive}</Badge>}
      />
      {!canManage ? <Alert>{s.readOnly}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>{s.scheduleTitle}</CardTitle>
          <CardDescription>{s.scheduleHint} ({timezone})</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {shifts.length === 0 ? <Alert tone="warning">{s.noSchedule}</Alert> : null}
          <ScheduleEditor
            action={replaceWeeklyScheduleAction.bind(null, slug, professional.id)}
            initial={shifts.map((x) => ({ weekday: x.weekday, start: formatTimeOfDay(x.startMinute), end: formatTimeOfDay(x.endMinute) }))}
            readOnly={!canManage}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{s.timeOffTitle}</CardTitle>
          <CardDescription>{s.timeOffHint}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {timeOff.length === 0 ? (
            <p className="text-sm text-muted-foreground">{s.noTimeOff}</p>
          ) : (
            <GroupedList>
              {timeOff.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium">{describeTimeOff(o.startsAt, o.endsAt, timezone)}</span>
                    {o.reason ? <span className="text-sm text-muted-foreground">{o.reason}</span> : null}
                  </div>
                  {canManage ? (
                    <ConfirmAction
                      action={removeTimeOffAction.bind(null, slug, o.id)}
                      title={s.removeTimeOffTitle}
                      description={s.removeTimeOffDescription}
                      confirmLabel={s.removeTimeOff}
                      successMessage={s.timeOffRemoved}
                    >
                      {s.removeTimeOff}
                    </ConfirmAction>
                  ) : null}
                </li>
              ))}
            </GroupedList>
          )}
          {canManage ? (
            <details className="rounded-md border border-border px-3 open:pb-3" open={timeOff.length === 0}>
              <summary className="cursor-pointer py-3 text-sm font-medium">{s.addTimeOff}</summary>
              <ActionForm action={addTimeOffAction.bind(null, slug, professional.id)} successMessage={s.timeOffSaved} noticeLabel={s.viewAffected} resetOnSuccess className="mt-1 sm:grid-cols-2">
                <TextField label={s.startDate} name="startDate" type="date" defaultValue={today} required />
                <TextField label={s.endDate} name="endDate" type="date" defaultValue={today} required />
                <TextField label={s.startTime} name="startTime" type="time" step={300} />
                <TextField label={s.endTime} name="endTime" type="time" step={300} />
                <TextField className="sm:col-span-2" label={s.reason} name="reason" maxLength={200} />
                <div className="sm:col-span-2"><SubmitButton>{s.addTimeOff}</SubmitButton></div>
              </ActionForm>
            </details>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{s.availabilityTitle}</CardTitle>
          <CardDescription>{s.availabilityHint}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {services.length === 0 ? (
            <p className="text-sm text-muted-foreground">{s.noActiveServices}</p>
          ) : (
            <form method="get" className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
              <div className="grid gap-1.5">
                <Label htmlFor="servicio">{s.service}</Label>
                <Select id="servicio" name="servicio" defaultValue={serviceId}>
                  {services.map((x) => (
                    <option key={x.id} value={x.id}>{x.name} ({x.durationMinutes} {s.minutes})</option>
                  ))}
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="fecha">{s.date}</Label>
                <Input id="fecha" name="fecha" type="date" defaultValue={date} />
              </div>
              <Button type="submit" variant="outline">{s.showAvailability}</Button>
            </form>
          )}
          {availability ? (
            availability.slots.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {availability.unavailableReason ? s.unavailable[availability.unavailableReason] : s.noSlots}
              </p>
            ) : (
              <div className="grid gap-2">
                <p className="text-sm text-muted-foreground">
                  {formatDate(availability.slots[0], { weekday: "long", day: "numeric", month: "long" }, timezone)} · {availability.slots.length} {s.slotsCount}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {availability.slots.map((slot) => (
                    <li key={slot.toISOString()} className="rounded-full border border-border bg-surface px-3 py-1.5 text-sm font-medium tabular-nums">
                      {formatTimeOfDay(utcToZoned(slot, timezone).minute)}
                    </li>
                  ))}
                </ul>
              </div>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
