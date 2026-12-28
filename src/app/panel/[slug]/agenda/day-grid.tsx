"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Clock, Plus, X } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge, StatusText } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm";
import { Input, Label } from "@/components/ui/input";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { cancelAppointmentAction, completeAppointmentAction, confirmAppointmentAction, markNoShowAction, openReminderAction, stampAppointmentAction } from "./actions";
import { STATUS_TONE } from "./status-tone";
import { ReminderButton } from "./[appointmentId]/reminder-button";

const a = t.agenda;
const g = a.grid;

export type GridStatus = keyof typeof STATUS_TONE;

/** Datos (serializables) de una cita para la rejilla. Los minutos son locales (desde medianoche). */
export interface GridAppointment {
  id: string;
  professionalId: string;
  startMinute: number;
  endMinute: number;
  startLabel: string;
  endLabel: string;
  status: GridStatus;
  statusLabel: string;
  serviceName: string;
  durationLabel: string;
  customerName: string;
  customerPhone: string | null;
  priceLabel: string | null;
  notes: string | null;
  cancelReason: string | null;
  isGuest: boolean;
  isWalkIn: boolean;
  bookedOnline: boolean;
  recurring: boolean;
  attendanceVoided: boolean;
  stampStatus: "NONE" | "GRANTED" | "DENIED" | string;
  stampProblem: string | null;
  stampWindowClosed: boolean;
  canOfferStamp: boolean;
  completeProblem: string | null;
  noShowProblem: string | null;
  completableFromLabel: string | null;
  noShowFromLabel: string | null;
  startsAtISO: string;
  active: boolean;
}

export interface GridBand {
  startMinute: number;
  endMinute: number;
}

export interface GridProfessional {
  id: string;
  name: string;
  active: boolean;
  colorKey: number;
  shifts: GridBand[];
  timeOff: GridBand[];
}

export interface DayGridProps {
  slug: string;
  base: string;
  timezone: string;
  date: string;
  canManage: boolean;
  canStamp: boolean;
  startMinute: number;
  endMinute: number;
  nowMinute: number | null;
  professionals: GridProfessional[];
  appointments: GridAppointment[];
}

/** Píxeles por minuto: una hora mide 60px de alto. */
const PPM = 1;
const HOUR = 60;
/** Alto mínimo de un bloque para que quede legible y tocable. */
const MIN_BLOCK = 26;

/** Paleta por profesional (tonos derivados de la marca). Se cicla si hay más profesionales que colores. */
const PALETTE = [
  { bg: "#e7edf5", border: "#cdd9ea", ink: "#2f5a8a" },
  { bg: "#f4e8d0", border: "#e6d3aa", ink: "#8b5e14" },
  { bg: "#e6f2ea", border: "#c6e2d1", ink: "#1d6b40" },
  { bg: "#f6ebd3", border: "#e8d4a6", ink: "#8a6a1a" },
  { bg: "#eef0f2", border: "#d7dce1", ink: "#44525f" },
  { bg: "#efe7da", border: "#ded0bb", ink: "#6b6257" },
] as const;

function paletteOf(key: number): (typeof PALETTE)[number] {
  return PALETTE[((key % PALETTE.length) + PALETTE.length) % PALETTE.length] ?? PALETTE[0];
}

function hourLabel(minute: number): string {
  const h = Math.floor(minute / 60);
  return `${String(h).padStart(2, "0")}:00`;
}

function newHref(base: string, date: string, professionalId: string): string {
  const qs = new URLSearchParams({ fecha: date, barbero: professionalId });
  return `${base}/nueva?${qs.toString()}`;
}

/** Zonas de trabajo (turnos recortados al rango visible) donde se puede tocar para crear una cita. */
function workingBands(p: GridProfessional, startMin: number, endMin: number): GridBand[] {
  return p.shifts
    .map((s) => ({ startMinute: Math.max(startMin, s.startMinute), endMinute: Math.min(endMin, s.endMinute) }))
    .filter((s) => s.endMinute > s.startMinute);
}

/** Zonas fuera de turno (complemento de los turnos) más los descansos, para sombrear. */
function offBands(p: GridProfessional, startMin: number, endMin: number): GridBand[] {
  const bands: GridBand[] = [];
  const shifts = [...p.shifts].sort((x, y) => x.startMinute - y.startMinute);
  let cursor = startMin;
  for (const s of shifts) {
    const sStart = Math.max(startMin, s.startMinute);
    if (sStart > cursor) bands.push({ startMinute: cursor, endMinute: sStart });
    cursor = Math.max(cursor, Math.min(endMin, s.endMinute));
  }
  if (cursor < endMin) bands.push({ startMinute: cursor, endMinute: endMin });
  for (const o of p.timeOff) {
    const from = Math.max(startMin, o.startMinute);
    const to = Math.min(endMin, o.endMinute);
    if (to > from) bands.push({ startMinute: from, endMinute: to });
  }
  return bands;
}

export function DayGrid({ slug, base, timezone, date, canManage, canStamp, startMinute, endMinute, nowMinute, professionals, appointments }: DayGridProps) {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);

  // Reloj: la línea de "ahora" arranca en la hora del servidor (nowMinute) y avanza un minuto cada 60s.
  const isToday = nowMinute !== null;
  const [now, setNow] = React.useState<number | null>(nowMinute);
  React.useEffect(() => {
    if (!isToday) return;
    const id = setInterval(() => setNow((m) => (m === null ? null : Math.min(24 * 60, m + 1))), 60_000);
    return () => clearInterval(id);
  }, [isToday]);

  const totalMin = Math.max(HOUR, endMinute - startMinute);
  const height = totalMin * PPM;
  const columns = `3.5rem repeat(${professionals.length}, minmax(9rem, 1fr))`;

  const hours: number[] = [];
  for (let m = Math.ceil(startMinute / 60) * 60; m <= endMinute; m += 60) hours.push(m);

  // Al montar, desplaza una sola vez para que se vea la hora actual (o la primera cita).
  const scrolledRef = React.useRef(false);
  React.useEffect(() => {
    if (scrolledRef.current) return;
    const el = bodyRef.current;
    if (!el) return;
    const focusMin = nowMinute ?? (appointments.length ? Math.min(...appointments.map((x) => x.startMinute)) : null);
    if (focusMin === null) return;
    el.scrollTop = Math.max(0, (focusMin - startMinute) * PPM - 80);
    scrolledRef.current = true;
  }, [nowMinute, startMinute, appointments]);

  const selected = selectedId ? (appointments.find((x) => x.id === selectedId) ?? null) : null;

  return (
    <div className="rounded-lg border border-border bg-surface">
      <p className="px-4 pt-3 text-xs text-muted-foreground lg:hidden">{g.scrollHint}</p>
      <div className="overflow-x-auto">
        <div className="min-w-[36rem]">
          {/* Cabecera: un profesional por columna. */}
          <div className="sticky top-0 z-30 grid border-b border-divider bg-surface/95 backdrop-blur" style={{ gridTemplateColumns: columns }}>
            <div aria-hidden className="border-r border-divider" />
            {professionals.map((p) => {
              const c = paletteOf(p.colorKey);
              return (
                <div key={p.id} className="flex items-center gap-2 border-r border-divider px-3 py-2 last:border-r-0">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.ink }} />
                  <span className="truncate text-sm font-semibold" title={p.name}>
                    {p.name}
                  </span>
                  {!p.active ? <Badge className="ml-auto">{a.inactiveProfessional}</Badge> : null}
                </div>
              );
            })}
          </div>

          {/* Cuerpo: eje de horas + columnas. */}
          <div ref={bodyRef} className="max-h-[70vh] overflow-y-auto">
            <div className="relative grid" style={{ gridTemplateColumns: columns }}>
              {/* Línea de "ahora" sobre las columnas (deja libre el eje de horas, 3.5rem). */}
              {now !== null && now >= startMinute && now <= endMinute ? (
                <div className="pointer-events-none absolute left-14 right-0 z-40 flex items-center" style={{ top: (now - startMinute) * PPM }}>
                  <span className="-ml-1.5 size-3 rounded-full bg-danger" />
                  <span className="h-px flex-1 bg-danger" />
                  <span className="rounded-l bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">{g.now}</span>
                </div>
              ) : null}
              {/* Eje de horas. */}
              <div className="relative border-r border-divider" style={{ height }}>
                {hours.map((m) => (
                  <div key={m} className="absolute right-1.5 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground" style={{ top: (m - startMinute) * PPM }}>
                    {hourLabel(m)}
                  </div>
                ))}
              </div>

              {/* Columnas por profesional. */}
              {professionals.map((p) => {
                const c = paletteOf(p.colorKey);
                const appts = appointments.filter((x) => x.professionalId === p.id);
                return (
                  <div
                    key={p.id}
                    className="relative border-r border-divider last:border-r-0"
                    style={{
                      height,
                      backgroundImage: `repeating-linear-gradient(to bottom, var(--color-divider) 0, var(--color-divider) 1px, transparent 1px, transparent ${HOUR * PPM}px)`,
                      backgroundPositionY: `${(hours[0] ?? startMinute) - startMinute === 0 ? 0 : ((hours[0] ?? startMinute) - startMinute) * PPM}px`,
                    }}
                  >
                    {/* Huecos para crear citas (debajo de todo). */}
                    {canManage
                      ? workingBands(p, startMinute, endMinute).map((bnd, i) => (
                          <Link
                            key={`free-${i}`}
                            href={newHref(base, date, p.id)}
                            className="group/slot absolute inset-x-0 z-0 flex items-start justify-center pt-1"
                            style={{ top: (bnd.startMinute - startMinute) * PPM, height: (bnd.endMinute - bnd.startMinute) * PPM }}
                            aria-label={g.newAppointment}
                          >
                            <span className="pointer-events-none inline-flex items-center gap-1 rounded-full border border-dashed border-brass/40 bg-surface/80 px-2 py-0.5 text-[11px] font-medium text-brass opacity-0 transition-opacity group-hover/slot:opacity-100 group-focus-visible/slot:opacity-100">
                              <Plus className="size-3" /> {g.newAppointment}
                            </span>
                          </Link>
                        ))
                      : null}

                    {/* Fuera de turno / descansos (bloquean el clic). */}
                    {offBands(p, startMinute, endMinute).map((bnd, i) => (
                      <div
                        key={`off-${i}`}
                        aria-hidden
                        className="absolute inset-x-0 z-10 cursor-not-allowed"
                        title={g.offShift}
                        style={{
                          top: (bnd.startMinute - startMinute) * PPM,
                          height: (bnd.endMinute - bnd.startMinute) * PPM,
                          backgroundColor: "color-mix(in srgb, var(--color-muted) 55%, transparent)",
                          backgroundImage: "repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-muted-foreground) 14%, transparent) 0, color-mix(in srgb, var(--color-muted-foreground) 14%, transparent) 1px, transparent 1px, transparent 7px)",
                        }}
                      />
                    ))}

                    {/* Citas. */}
                    {appts.map((x) => {
                      const dim = x.status === "CANCELLED" || x.attendanceVoided;
                      const top = (x.startMinute - startMinute) * PPM;
                      const h = Math.max(MIN_BLOCK, (x.endMinute - x.startMinute) * PPM);
                      return (
                        <button
                          key={x.id}
                          type="button"
                          onClick={() => setSelectedId(x.id)}
                          className={cn(
                            "absolute inset-x-1 z-20 flex flex-col overflow-hidden rounded-md border px-2 py-1 text-left shadow-sm transition-transform",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:z-40 hover:shadow-md",
                            dim && "opacity-70",
                          )}
                          style={{ top, height: h, backgroundColor: c.bg, borderColor: c.border, color: c.ink }}
                          aria-label={`${x.startLabel} ${x.serviceName} · ${x.customerName}`}
                        >
                          <span className="text-[11px] font-semibold tabular-nums">{x.startLabel}</span>
                          <span className={cn("truncate text-xs font-medium", dim && "line-through")}>{x.serviceName}</span>
                          {h > MIN_BLOCK + 14 ? <span className="truncate text-[11px] opacity-80">{x.customerName}</span> : null}
                        </button>
                      );
                    })}

                    {appts.length === 0 && offBands(p, startMinute, endMinute).length === 0 ? (
                      <p className="pointer-events-none absolute inset-x-0 top-4 z-0 text-center text-xs text-muted-foreground">{g.emptyDay}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <AppointmentDetail appt={selected} slug={slug} base={base} timezone={timezone} canManage={canManage} canStamp={canStamp} onClose={() => setSelectedId(null)} />
    </div>
  );
}

function AppointmentDetail({
  appt,
  slug,
  base,
  timezone,
  canManage,
  canStamp,
  onClose,
}: {
  appt: GridAppointment | null;
  slug: string;
  base: string;
  timezone: string;
  canManage: boolean;
  canStamp: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={appt !== null} onOpenChange={(v) => (!v ? onClose() : undefined)}>
      <Dialog.Portal>
        <Dialog.Overlay className="agenda-overlay fixed inset-0 z-40 bg-primary/40" />
        <Dialog.Content
          className={cn(
            "agenda-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col overflow-hidden rounded-t-2xl border border-border bg-surface shadow-2xl",
            "sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[24rem] sm:rounded-none sm:rounded-l-2xl",
          )}
        >
          {appt ? <DetailBody appt={appt} slug={slug} base={base} timezone={timezone} canManage={canManage} canStamp={canStamp} /> : <Dialog.Title className="sr-only">{g.openDetail}</Dialog.Title>}
          <Dialog.Close asChild>
            <button type="button" className="absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted" aria-label={g.close}>
              <X className="size-5" />
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DetailBody({ appt, slug, base, timezone, canManage, canStamp }: { appt: GridAppointment; slug: string; base: string; timezone: string; canManage: boolean; canStamp: boolean }) {
  const expected = { expectedStatus: appt.status, expectedStartsAt: appt.startsAtISO };
  const summary = `${appt.startLabel} · ${appt.serviceName} · ${appt.customerName}`;
  const showComplete = appt.active || appt.status === "NO_SHOW";
  const canComplete = appt.completeProblem === null;
  const canNoShow = appt.noShowProblem === null;
  const hints = [
    showComplete && appt.completeProblem === "TOO_EARLY" && appt.completableFromLabel ? a.completeFrom.replace("{t}", appt.completableFromLabel) : null,
    showComplete && appt.completeProblem === "TOO_LATE" ? a.completeTooLate : null,
    appt.active && appt.noShowProblem === "TOO_EARLY" && appt.noShowFromLabel ? a.noShowFromHint.replace("{t}", appt.noShowFromLabel) : null,
    appt.stampStatus === "DENIED" && appt.stampProblem ? appt.stampProblem : null,
    appt.stampWindowClosed ? a.stampWindowClosed : null,
  ].filter(Boolean) as string[];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-divider px-5 py-4 pr-12">
        <StatusText tone={STATUS_TONE[appt.status]} className="text-sm">
          {appt.statusLabel}
        </StatusText>
        <Dialog.Title className="mt-1 type-title text-lg">{appt.customerName}</Dialog.Title>
        <Dialog.Description className="mt-0.5 flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
          <Clock className="size-3.5" />
          {appt.startLabel}–{appt.endLabel} · {appt.durationLabel}
        </Dialog.Description>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {appt.isGuest ? <Badge>{a.guest}</Badge> : null}
          {appt.isWalkIn ? <Badge>{a.walkInBadge}</Badge> : null}
          {appt.bookedOnline ? <Badge>{a.onlineBadge}</Badge> : null}
          {appt.recurring ? <Badge>{a.series.badge}</Badge> : null}
          {appt.attendanceVoided ? <Badge tone="danger">{a.attendanceVoided}</Badge> : null}
          {appt.stampStatus === "GRANTED" ? <Badge tone="success">{a.stampGrantedBadge}</Badge> : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm">
        <dl className="grid gap-2">
          <div>
            <dt className="text-xs text-muted-foreground">{g.service}</dt>
            <dd className="font-medium">
              {appt.serviceName}
              {appt.priceLabel ? ` · ${appt.priceLabel}` : ""}
            </dd>
          </div>
          {appt.customerPhone ? (
            <div>
              <dt className="text-xs text-muted-foreground">{a.customerPhone}</dt>
              <dd className="tabular-nums">{appt.customerPhone}</dd>
            </div>
          ) : null}
          {appt.notes ? (
            <div>
              <dt className="text-xs text-muted-foreground">{a.notes}</dt>
              <dd className="whitespace-pre-line text-muted-foreground">{appt.notes}</dd>
            </div>
          ) : null}
          {appt.cancelReason ? (
            <div>
              <dt className="text-xs text-muted-foreground">{a.cancelledReason}</dt>
              <dd className="text-muted-foreground">{appt.cancelReason}</dd>
            </div>
          ) : null}
        </dl>

        {hints.length ? <p className="mt-3 text-xs text-muted-foreground">{hints.join(" · ")}</p> : null}

        <div className="mt-4">
          <Link href={`${base}/${appt.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-brass underline underline-offset-4">
            {g.fullDetail}
          </Link>
        </div>
      </div>

      {canManage ? (
        <div className="grid gap-2 border-t border-divider px-5 py-4">
          {appt.status === "PENDING" ? (
            <ConfirmAction
              action={confirmAppointmentAction.bind(null, slug, appt.id, expected)}
              title={a.confirmTitle}
              description={summary}
              confirmLabel={a.confirm}
              successMessage={a.confirmed}
              variant="default"
              size="default"
              triggerClassName="w-full"
            >
              {a.confirm}
            </ConfirmAction>
          ) : null}

          {showComplete && canComplete ? (
            <ConfirmAction
              action={completeAppointmentAction.bind(null, slug, appt.id, expected)}
              title={a.completeTitle}
              description={summary}
              confirmLabel={a.complete}
              successMessage={a.completedToast}
              variant={appt.status === "PENDING" ? "outline" : "default"}
              size="default"
              triggerClassName="w-full"
            >
              {a.complete}
            </ConfirmAction>
          ) : null}

          {appt.canOfferStamp && canStamp ? (
            <ActionForm action={stampAppointmentAction.bind(null, slug, appt.id)} successMessage={a.stampGranted}>
              <SubmitButton size="default" className="w-full" pendingText={a.giveStamp}>
                {a.giveStamp}
              </SubmitButton>
            </ActionForm>
          ) : null}

          {appt.active ? <ReminderButton timezone={timezone} opened={false} openAction={openReminderAction.bind(null, slug, appt.id)} /> : null}

          <Button asChild variant="outline" size="default" className="w-full">
            <Link href={`${base}/${appt.id}`}>{a.reschedule}</Link>
          </Button>

          {appt.active && canNoShow ? (
            <ConfirmAction
              action={markNoShowAction.bind(null, slug, appt.id, expected)}
              title={a.noShowTitle}
              description={`${summary}. ${a.noShowDescription}`}
              confirmLabel={a.noShow}
              successMessage={a.noShowMarked}
              variant="ghost"
              size="default"
              triggerClassName="w-full"
            >
              {a.noShow}
            </ConfirmAction>
          ) : null}

          {appt.active ? (
            <ConfirmAction
              action={cancelAppointmentAction.bind(null, slug, appt.id, expected)}
              title={a.cancelTitle}
              description={a.cancelDescription}
              confirmLabel={a.cancel}
              successMessage={a.cancelled}
              variant="ghost"
              size="default"
              danger
              triggerClassName="w-full text-danger"
              extra={
                <div className="grid gap-1.5">
                  <Label htmlFor={`panel-reason-${appt.id}`}>{a.cancelReason}</Label>
                  <Input id={`panel-reason-${appt.id}`} name="reason" maxLength={200} />
                </div>
              }
            >
              {a.cancel}
            </ConfirmAction>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
