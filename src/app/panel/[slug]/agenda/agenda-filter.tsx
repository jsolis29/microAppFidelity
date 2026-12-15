import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t } from "@/i18n";
import { agendaHref, type AgendaView } from "@/server/modules/barbershop/agenda-week";
import { agendaFilterParam, ALL_PROFESSIONALS_TOKEN, isMyAppointmentsFilter } from "@/server/modules/barbershop/links";

const a = t.agenda;

/** Cambio entre vista de día y de semana; conserva fecha y barberos. */
export function AgendaViewSwitch({ base, vista, fecha, barberos }: { base: string; vista: AgendaView; fecha: string; barberos: string[] }) {
  const item = (v: AgendaView, label: string) => {
    const current = v === vista;
    return (
      <Link
        href={agendaHref(base, { vista: v, fecha, barberos })}
        aria-current={current ? "page" : undefined}
        className={`flex min-h-11 flex-1 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors ${
          current ? "bg-primary font-semibold text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-surface hover:text-foreground"
        }`}
      >
        {label}
      </Link>
    );
  };
  return (
    <nav aria-label={a.viewLabel} className="flex gap-1 rounded-lg border border-border bg-muted p-1 sm:max-w-xs">
      {item("dia", a.viewDay)}
      {item("semana", a.viewWeek)}
    </nav>
  );
}

/**
 * Filtro por fecha y por varios barberos (formulario GET: la URL queda compartible, sin JS).
 * Cada barbero marcado va como `barbero=<id>` repetido. "Todos" quita el filtro y conserva vista y fecha.
 * INC-14: "Mis citas" (solo si el usuario tiene un barbero vinculado) filtra por su barbero. Para quien abre por
 * defecto en "Mis citas", "Todos" y el formulario sin marcas llevan `barbero=todos`.
 */
export function AgendaFilter({
  base,
  vista,
  fecha,
  options,
  selectedIds,
  myProfessionalId = null,
  defaultMine = false,
}: {
  base: string;
  vista: AgendaView;
  fecha: string;
  options: { id: string; name: string; active: boolean }[];
  selectedIds: string[];
  myProfessionalId?: string | null;
  defaultMine?: boolean;
}) {
  const selected = new Set(selectedIds);
  const mine = isMyAppointmentsFilter(selectedIds, myProfessionalId);
  const summary = mine
    ? a.filterMine
    : selectedIds.length
      ? a.filterShowing.replace("{n}", String(selectedIds.length)).replace("{total}", String(options.length))
      : a.filterAll;
  const chip = (current: boolean) =>
    `inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
      current ? "border-brass bg-brass-soft font-semibold text-foreground" : "border-border bg-surface hover:bg-muted"
    }`;
  return (
    <form method="get" action={base} className="grid gap-3">
      {vista === "semana" ? <input type="hidden" name="vista" value="semana" /> : null}
      {defaultMine ? <input type="hidden" name="barbero" value={ALL_PROFESSIONALS_TOKEN} /> : null}
      <div className="grid gap-1.5 sm:max-w-xs">
        <Label htmlFor="agenda-fecha">{t.barbershop.date}</Label>
        <Input id="agenda-fecha" type="date" name="fecha" defaultValue={fecha} className="min-h-11" />
      </div>
      {options.length ? (
        <fieldset className="grid gap-2">
          <legend className="type-eyebrow mb-1.5">
            {a.professionalsFilter} <span className="font-normal normal-case tracking-normal text-muted-foreground">· {summary}</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {myProfessionalId ? (
              <Link href={agendaHref(base, { vista, fecha, barberos: [myProfessionalId] })} aria-current={mine ? "true" : undefined} className={chip(mine)}>
                {a.myAppointments}
              </Link>
            ) : null}
            <Link
              href={agendaHref(base, { vista, fecha, barberos: agendaFilterParam([], defaultMine) })}
              aria-current={selectedIds.length === 0 ? "true" : undefined}
              className={chip(selectedIds.length === 0)}
            >
              {a.allShort}
            </Link>
            {options.map((p) => (
              <label
                key={p.id}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm transition-colors hover:bg-muted has-checked:border-brass has-checked:bg-brass-soft has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-ring"
              >
                <input type="checkbox" name="barbero" value={p.id} defaultChecked={selected.has(p.id)} className="size-4 accent-brass" />
                <span>
                  {p.name}
                  {!p.active ? <span className="text-muted-foreground"> ({a.inactiveProfessional.toLowerCase()})</span> : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <div>
        <Button type="submit" variant="outline" className="min-h-11">
          {a.filter}
        </Button>
      </div>
    </form>
  );
}
