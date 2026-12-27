"use client";

import Link from "next/link";
import * as React from "react";
import { ActionForm, SubmitButton, useFieldErrors, type FormAction } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Email } from "@/components/ui/email";
import { TextAreaField, TextField } from "@/components/ui/form-fields";
import { Input, Label, Select } from "@/components/ui/input";
import { CheckboxField } from "@/components/ui/form-fields";
import { Alert, chipClassName, GroupedList } from "@/components/ui/misc";
import { formatDate, t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";
import { BOOKING_WINDOW_DAYS } from "@/server/modules/barbershop/appointments";
import { RECURRENCE_MONTHS, RECURRENCE_WEEKS } from "@/server/modules/barbershop/recurrence";

const a = t.agenda;

type SlotsResult = {
  date: string;
  timezone: string;
  durationMinutes: number;
  options: { professionalId: string; professionalName: string; slots: string[]; unavailableReason: string | null }[];
};
type CustomerHit = { id: string; displayName: string; phone: string | null; email: string };
type Target = { date: string; professionalId: string };
const pub = t.publicBooking;

export type FindSlots = (input: { serviceId: string; date: string; professionalId?: string; excludeAppointmentId?: string }) => Promise<ActionResult<SlotsResult>>;
type SeriesPreview = { count: number; skipped: { date: string; reason: "BUSY" | "OFF" }[]; lastDate: string };
export type PreviewSeries = (input: { serviceId: string; professionalId: string; startsAt: string; repeatWeeks: string; repeatMonths: string }) => Promise<ActionResult<SeriesPreview>>;
export type SearchCustomers = (q: string) => Promise<ActionResult<CustomerHit[]>>;

function FieldError({ name }: { name: string }) {
  const errors = useFieldErrors(name);
  if (!errors?.length) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {errors[0]}
    </p>
  );
}

/** Si el guardado falla por el horario (p. ej. alguien lo tomó antes), vuelve a pedir los horarios. */
function ReloadOnSlotError({ onError }: { onError: () => void }) {
  const errors = useFieldErrors("startsAt");
  React.useEffect(() => {
    if (errors?.length) onError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors]);
  return null;
}

/** Opciones como fichas de un toque (radiogroup accesible). Escribe su valor en un input oculto aparte. */
export function ChipGroup({
  label,
  name,
  value,
  onChange,
  options,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const id = `chips-${name}`;
  return (
    <div className="grid gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-2">
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value || "_any"}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className={chipClassName(selected)}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <FieldError name={name} />
    </div>
  );
}

/**
 * Servicio como lista desplegable (reserva pública, citas y visitas sin cita del panel): con muchos servicios y nombres
 * largos, las fichas ocupaban media pantalla en el celular. Escribe su valor en el input oculto `name` del formulario, como ChipGroup.
 */
export function ServiceSelect({ label, name, value, onChange, options }: { label: string; name: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const id = `select-${name}`;
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} required className="w-full min-w-0 truncate">
        {options.length > 1 ? (
          <option value="" disabled>
            {a.pickService}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <FieldError name={name} />
    </div>
  );
}

/** Botón de guardar fijo al pie en el celular (encima de la barra inferior), normal en escritorio. */
export function StickySubmit({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) {
  return (
    <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 -mx-1 bg-surface/95 px-1 py-2 backdrop-blur lg:static lg:bg-transparent lg:p-0">
      <SubmitButton className="w-full sm:w-auto" disabled={disabled}>
        {children}
      </SubmitButton>
    </div>
  );
}

function timeLabel(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

/** Buscador de clientes del negocio o cliente sin registro (nombre + teléfono). Escribe profileId o guestName/guestPhone. */
export function CustomerPicker({
  searchCustomers,
  optional = false,
  registeredOnly = false,
  linkSubmit,
}: {
  searchCustomers: SearchCustomers | null;
  optional?: boolean;
  /** Solo clientes registrados, sin la opción de invitado (vincular una visita, INC-14). */
  registeredOnly?: boolean;
  /**
   * Vincular una visita (INC-14, N-1 del PO): aviso visible justo encima del botón, que lleva el nombre elegido
   * ("{nombre}" en `label`). Sin cliente elegido el botón queda deshabilitado.
   */
  linkSubmit?: { label: string; warning: string; pickFirst: string };
}) {
  const [guest, setGuest] = React.useState(searchCustomers === null && !registeredOnly);
  const [saveCustomer, setSaveCustomer] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [found, setFound] = React.useState<{ q: string; hits: CustomerHit[] } | null>(null);
  const [picked, setPicked] = React.useState<CustomerHit | null>(null);
  const term = q.trim();
  const active = !guest && !picked && !!searchCustomers && term.length >= 2;

  React.useEffect(() => {
    if (!active || !searchCustomers) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const r = await searchCustomers(term);
      if (!stale) setFound({ q: term, hits: r.ok ? r.data : [] });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [active, term, searchCustomers]);

  const hits = active && found?.q === term ? found.hits : null;
  const searching = active && found?.q !== term;

  return (
    <fieldset className="grid gap-3">
      <legend className="mb-2 text-sm font-medium">{a.step.customer}</legend>
      {searchCustomers && !registeredOnly ? (
        <div className="flex gap-2" role="group">
          <Button type="button" variant={guest ? "outline" : "default"} onClick={() => setGuest(false)} aria-pressed={!guest}>
            {a.registeredToggle}
          </Button>
          <Button type="button" variant={guest ? "default" : "outline"} onClick={() => { setGuest(true); setPicked(null); }} aria-pressed={guest}>
            {a.guestToggle}
          </Button>
        </div>
      ) : null}
      {guest ? (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label={a.guestName} name="guestName" maxLength={80} autoComplete="off" />
            <TextField label={a.guestPhone} name="guestPhone" type="tel" maxLength={30} autoComplete="off" />
          </div>
          {/* Registro en el local: solo quien puede buscar clientes (después los va a encontrar). */}
          {searchCustomers ? (
            <>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                <input type="checkbox" name="newCustomer" checked={saveCustomer} onChange={(e) => setSaveCustomer(e.target.checked)} className="size-4 accent-primary" />
                {a.saveAsCustomer}
              </label>
              {saveCustomer ? (
                <div className="grid gap-3 rounded-md border border-border bg-muted/40 p-3">
                  <p className="text-sm text-muted-foreground">{a.saveAsCustomerHint}</p>
                  <TextField label={a.guestCedula} name="guestCedula" inputMode="numeric" maxLength={20} autoComplete="off" hint={a.guestCedulaHint} required />
                  <TextField label={a.guestEmail} name="guestEmail" type="email" inputMode="email" maxLength={254} autoComplete="off" required />
                  <div>
                    <label className="flex min-h-11 items-start gap-2 pt-2.5 text-sm">
                      <input type="checkbox" name="termsAccepted" required className="mt-0.5 size-4 shrink-0 accent-primary" />
                      <span>
                        {a.termsAcceptedInPerson} (
                        <a href="/legal/terminos" target="_blank" className="underline underline-offset-2">{a.termsLink}</a>,{" "}
                        <a href="/legal/privacidad" target="_blank" className="underline underline-offset-2">{a.privacyLink}</a>)
                      </span>
                    </label>
                    <FieldError name="termsAccepted" />
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : picked ? (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted px-3 py-2">
          <input type="hidden" name="profileId" value={picked.id} />
          <div className="min-w-0 text-sm">
            <p className="font-medium">{picked.displayName}</p>
            <p className="truncate text-muted-foreground">
              {picked.phone ?? <Email value={picked.email} />}
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => { setPicked(null); setQ(""); }}>
            {a.change}
          </Button>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="customer-q">{a.customerSearch}</Label>
          <Input id="customer-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={a.customerSearchPlaceholder} autoComplete="off" />
          {searching ? <p className="text-sm text-muted-foreground">{a.searching}</p> : null}
          {hits && !searching ? (
            hits.length ? (
              <GroupedList>
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => setPicked(h)}>
                      <span className="font-medium">{h.displayName}</span>
                      <span className="block truncate text-muted-foreground">
                        {h.phone ? `${h.phone} · ` : ""}
                        <Email value={h.email} />
                      </span>
                    </button>
                  </li>
                ))}
              </GroupedList>
            ) : (
              <p className="text-sm text-muted-foreground">{a.noCustomers}</p>
            )
          ) : null}
          {optional ? <p className="text-sm text-muted-foreground">{a.keepCustomer}</p> : null}
        </div>
      )}
      <FieldError name="guestName" />
      <FieldError name="profileId" />
      {linkSubmit ? (
        <>
          <Alert tone="warning">{linkSubmit.warning}</Alert>
          <div>
            <SubmitButton className="min-h-11" disabled={!picked}>
              {picked ? linkSubmit.label.replace("{nombre}", picked.displayName) : linkSubmit.pickFirst}
            </SubmitButton>
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

const dayLabel = (date: string) => formatDate(`${date}T12:00:00Z`, { weekday: "short", day: "numeric", month: "short", year: "numeric" }, "UTC");

/**
 * "Repetir la cita": cada cuánto y durante cuánto. Con la hora elegida pide al servidor cuántas se crean y qué fechas
 * se omiten; esas fechas viajan en el formulario para que el guardado falle si la disponibilidad cambió.
 */
function RepeatFields({ slot, serviceId, preview, onReady }: { slot: { startsAt: string; professionalId: string } | null; serviceId: string; preview: PreviewSeries; onReady: (v: { ready: boolean; count: number | null }) => void }) {
  const s = a.series;
  const [weeks, setWeeks] = React.useState("");
  const [months, setMonths] = React.useState("12");
  const key = weeks && slot ? JSON.stringify([serviceId, slot.professionalId, slot.startsAt, weeks, months]) : null;
  const [fetched, setFetched] = React.useState<{ key: string; data: SeriesPreview | null; error: string | null } | null>(null);
  const startsAt = slot?.startsAt;
  const professionalId = slot?.professionalId;

  React.useEffect(() => {
    if (!key || !startsAt || !professionalId) return;
    let stale = false;
    preview({ serviceId, professionalId, startsAt, repeatWeeks: weeks, repeatMonths: months }).then((r) => {
      if (!stale) setFetched({ key, data: r.ok ? r.data : null, error: r.ok ? null : r.error.message });
    });
    return () => {
      stale = true;
    };
  }, [key, serviceId, professionalId, startsAt, weeks, months, preview]);

  const current = key && fetched?.key === key ? fetched : null;
  const data = current?.data ?? null;
  const count = data?.count ?? null;
  const ready = !weeks || (data !== null && data.count > 0);
  React.useEffect(() => onReady({ ready, count: weeks ? count : null }), [ready, count, weeks, onReady]);

  return (
    <fieldset className="grid gap-3">
      <legend className="mb-2 text-sm font-medium">{s.legend}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="b-repeat">{s.frequency}</Label>
          <Select id="b-repeat" name="repeatWeeks" value={weeks} onChange={(e) => setWeeks(e.target.value)} className="w-full min-w-0">
            <option value="">{s.never}</option>
            {RECURRENCE_WEEKS.map((n) => (
              <option key={n} value={n}>{s.every[n]}</option>
            ))}
          </Select>
        </div>
        {weeks ? (
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="b-months">{s.during}</Label>
            <Select id="b-months" name="repeatMonths" value={months} onChange={(e) => setMonths(e.target.value)} className="w-full min-w-0">
              {RECURRENCE_MONTHS.map((n) => (
                <option key={n} value={n}>{s.months[n]}</option>
              ))}
            </Select>
            <FieldError name="repeatMonths" />
          </div>
        ) : null}
      </div>
      {weeks ? (
        <div aria-live="polite" className="grid gap-2 text-sm">
          {!slot ? (
            <p className="text-muted-foreground">{s.pickSlotFirst}</p>
          ) : !current ? (
            <p className="text-muted-foreground">{s.loading}</p>
          ) : current.error ? (
            <p className="text-danger">{current.error}</p>
          ) : data ? (
            <>
              <input type="hidden" name="seriesSkipped" value={data.skipped.map((x) => x.date).join(",")} />
              <p className="font-medium">{s.summary.replace("{n}", String(data.count)).replace("{fecha}", dayLabel(data.lastDate))}</p>
              {data.skipped.length ? (
                <Alert tone="warning">
                  <p>{s.skipped.replace("{n}", String(data.skipped.length))}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {data.skipped.map((x) => (
                      <li key={x.date}>{dayLabel(x.date)}: {s.reason[x.reason]}</li>
                    ))}
                  </ul>
                </Alert>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

/**
 * Nueva cita o reprogramación: servicio → barbero (o "cualquiera") → fecha → hora → (cliente → notas).
 * Los horarios vienen del servidor (findSlots) con la misma regla que valida el guardado.
 * `public`: la usa el cliente desde el enlace para agendar (nombre, teléfono y términos; sin buscar clientes).
 */
export function BookingForm<T = Target>({
  mode,
  action,
  findSlots,
  searchCustomers,
  services,
  professionals,
  timezone,
  minDate,
  maxDate,
  agendaHref,
  initial,
  excludeAppointmentId,
  onSaved,
  submitStyle,
  previewSeries,
  windowDays = BOOKING_WINDOW_DAYS,
}: {
  mode: "create" | "reschedule" | "public";
  action: FormAction<T>;
  findSlots: FindSlots;
  searchCustomers?: SearchCustomers | null;
  services: { id: string; label: string }[];
  professionals: { id: string; name: string }[];
  timezone: string;
  minDate: string;
  maxDate: string;
  /** Agenda a la que se vuelve al guardar (solo el personal). */
  agendaHref?: string;
  initial: { serviceId?: string; professionalId?: string; date: string };
  excludeAppointmentId?: string;
  onSaved?: (data: T) => void;
  submitStyle?: React.CSSProperties;
  /** Citas recurrentes (solo el personal, al crear). */
  previewSeries?: PreviewSeries;
  windowDays?: number;
}) {
  const [repeat, setRepeat] = React.useState<{ ready: boolean; count: number | null }>({ ready: true, count: null });
  const [serviceId, setServiceId] = React.useState(initial.serviceId ?? "");
  const [professionalId, setProfessionalId] = React.useState(initial.professionalId ?? "");
  const [date, setDate] = React.useState(initial.date);
  const [reloadKey, setReloadKey] = React.useState(0);
  const ready = !!serviceId && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const key = JSON.stringify([serviceId, professionalId, date, reloadKey]);
  // Resultado y hora elegida quedan ligados a la consulta: si cambia, se descartan sin efectos extra.
  const [fetched, setFetched] = React.useState<{ key: string; data: SlotsResult | null; error: string | null } | null>(null);
  const [picked, setPicked] = React.useState<{ key: string; startsAt: string; professionalId: string } | null>(null);

  React.useEffect(() => {
    if (!ready) return;
    let stale = false;
    findSlots({ serviceId, date, professionalId: professionalId || undefined, excludeAppointmentId }).then((r) => {
      if (!stale) setFetched({ key, data: r.ok ? r.data : null, error: r.ok ? null : r.error.message });
    });
    return () => {
      stale = true;
    };
  }, [ready, key, serviceId, professionalId, date, findSlots, excludeAppointmentId]);

  const current = ready && fetched?.key === key ? fetched : null;
  const result = current?.data ?? null;
  const error = current?.error ?? null;
  const loading = ready && !current;
  const slot = picked?.key === key ? picked : null;
  const setSlot = (v: { startsAt: string; professionalId: string }) => setPicked({ key, ...v });

  // "Cualquiera": una ficha por hora; se asigna el primer barbero libre (orden del catálogo).
  const chips = React.useMemo(() => {
    if (!result) return [];
    const byTime = new Map<string, { startsAt: string; professionalId: string; professionalName: string }>();
    for (const o of result.options) {
      for (const s of o.slots) if (!byTime.has(s)) byTime.set(s, { startsAt: s, professionalId: o.professionalId, professionalName: o.professionalName });
    }
    return [...byTime.values()].sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  }, [result]);
  const reason = result && !professionalId ? null : (result?.options[0]?.unavailableReason ?? null);
  const pickedName = slot ? professionals.find((p) => p.id === slot.professionalId)?.name : null;

  return (
    <ActionForm
      action={action}
      successMessage={mode === "create" ? (repeat.count !== null ? a.series.created : a.created) : mode === "reschedule" ? a.rescheduled : undefined}
      redirectTo={agendaHref ? (d: T) => `${agendaHref}?vista=dia&fecha=${(d as Target).date}` : undefined}
      onSuccess={onSaved}
    >
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="professionalId" value={slot?.professionalId ?? professionalId} />
      <input type="hidden" name="startsAt" value={slot?.startsAt ?? ""} />

      <ServiceSelect label={a.step.service} name="serviceId" value={serviceId} onChange={setServiceId} options={services.map((x) => ({ value: x.id, label: x.label }))} />
      <ChipGroup
        label={mode === "public" ? pub.professional : a.step.professional}
        name="professionalId"
        value={professionalId}
        onChange={setProfessionalId}
        options={[{ value: "", label: a.anyProfessional }, ...professionals.map((p) => ({ value: p.id, label: p.name }))]}
      />
      <div className="grid min-w-0 gap-1.5 sm:max-w-xs">
        <Label htmlFor="b-date">{a.step.date}</Label>
        <Input id="b-date" type="date" value={date} min={minDate} max={maxDate} onChange={(e) => setDate(e.target.value)} required className="w-full min-w-0" />
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">{a.pickSlot}</legend>
        {!serviceId ? (
          <p className="text-sm text-muted-foreground">{a.pickService}</p>
        ) : loading ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {a.loadingSlots}
          </p>
        ) : error ? (
          <p className="text-sm text-danger">{error}</p>
        ) : chips.length === 0 ? (
          <p className="text-sm text-muted-foreground">{reason ? t.barbershop.unavailable[reason as keyof typeof t.barbershop.unavailable] : a.noSlots}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {chips.map((c) => {
              const selected = slot?.startsAt === c.startsAt;
              return (
                <button
                  key={c.startsAt}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSlot({ startsAt: c.startsAt, professionalId: c.professionalId })}
                  className={chipClassName(selected, "min-w-[4.5rem] tabular-nums")}
                >
                  {timeLabel(c.startsAt, timezone)}
                </button>
              );
            })}
          </div>
        )}
        {slot && !professionalId && pickedName ? (
          <p className="text-sm text-muted-foreground">
            {a.step.professional}: <span className="font-medium text-foreground">{pickedName}</span>
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">{a.windowHint.replace("{n}", String(windowDays))}</p>
        <FieldError name="startsAt" />
        <ReloadOnSlotError onError={() => setReloadKey((k) => k + 1)} />
      </fieldset>

      {mode === "create" ? (
        <>
          {previewSeries ? <RepeatFields slot={slot} serviceId={serviceId} preview={previewSeries} onReady={setRepeat} /> : null}
          <CustomerPicker searchCustomers={searchCustomers ?? null} />
          <TextAreaField label={a.notes} name="notes" maxLength={500} rows={2} hint={a.notesHint} />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="confirmed" defaultChecked className="size-4 accent-primary" />
            {a.confirmedOnCreate}
          </label>
        </>
      ) : mode === "public" ? (
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm font-medium">{pub.yourData}</legend>
          <TextField label={pub.name} name="name" maxLength={80} autoComplete="name" required />
          <TextField label={pub.cedula} name="cedula" inputMode="numeric" maxLength={20} autoComplete="off" hint={pub.cedulaHint} required />
          <TextField label={pub.email} name="email" type="email" inputMode="email" maxLength={254} autoComplete="email" hint={pub.emailHint} required />
          <TextField label={pub.phone} name="phone" type="tel" inputMode="tel" maxLength={30} autoComplete="tel" hint={pub.phoneHint} required />
          <CheckboxField
            name="acceptTerms"
            label={
              <>
                Acepto los <Link href="/legal/terminos" className="underline" target="_blank">términos</Link> y la{" "}
                <Link href="/legal/privacidad" className="underline" target="_blank">política de privacidad</Link>.
              </>
            }
          />
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">{a.rescheduleHint}</p>
      )}

      {mode === "public" ? (
        <SubmitButton size="lg" className="w-full" style={submitStyle} disabled={!slot} pendingText={pub.submitting}>
          {pub.submit}
        </SubmitButton>
      ) : (
        <StickySubmit disabled={!slot || !repeat.ready}>{mode === "reschedule" ? a.saveReschedule : repeat.count !== null ? a.series.save.replace("{n}", String(repeat.count)) : a.save}</StickySubmit>
      )}
    </ActionForm>
  );
}

/** Llegada sin cita: barbero y servicio en fichas, cliente opcional y notas. Empieza "ahora". */
export function WalkInForm({
  action,
  services,
  professionals,
  searchCustomers,
  agendaHref,
  initialProfessionalId,
}: {
  action: FormAction<Target>;
  services: { id: string; label: string }[];
  professionals: { id: string; name: string }[];
  searchCustomers: SearchCustomers | null;
  agendaHref: string;
  initialProfessionalId?: string;
}) {
  const [serviceId, setServiceId] = React.useState(services.length === 1 ? services[0]!.id : "");
  const [professionalId, setProfessionalId] = React.useState(initialProfessionalId ?? (professionals.length === 1 ? professionals[0]!.id : ""));
  return (
    <ActionForm action={action} successMessage={a.walkInSaved} redirectTo={(d: Target) => `${agendaHref}?vista=dia&fecha=${d.date}`}>
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="professionalId" value={professionalId} />
      <ChipGroup label={a.step.professional} name="professionalId" value={professionalId} onChange={setProfessionalId} options={professionals.map((p) => ({ value: p.id, label: p.name }))} />
      <ServiceSelect label={a.step.service} name="serviceId" value={serviceId} onChange={setServiceId} options={services.map((x) => ({ value: x.id, label: x.label }))} />
      <CustomerPicker searchCustomers={searchCustomers} />
      <TextAreaField label={a.notes} name="notes" maxLength={500} rows={2} hint={a.notesHint} />
      <StickySubmit disabled={!serviceId || !professionalId}>{a.walkInSave}</StickySubmit>
    </ActionForm>
  );
}
