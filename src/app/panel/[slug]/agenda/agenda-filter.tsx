import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { chipClassName, SegmentedNav } from "@/components/ui/misc";
import { t } from "@/i18n";
import { agendaHref, type AgendaView } from "@/server/modules/barbershop/agenda-week";
import { agendaFilterParam, ALL_PROFESSIONALS_TOKEN, isMyAppointmentsFilter } from "@/server/modules/barbershop/links";

const a = t.agenda;

/** Cambio entre vista de día y de semana; conserva fecha y barberos. */
export function AgendaViewSwitch({ base, vista, fecha, barberos }: { base: string; vista: AgendaView; fecha: string; barberos: string[] }) {
  return (
    <SegmentedNav
      label={a.viewLabel}
      className="sm:max-w-xs"
      items={[
        { key: "dia", href: agendaHref(base, { vista: "dia", fecha, barberos }), label: a.viewDay, active: vista === "dia" },
        { key: "semana", href: agendaHref(base, { vista: "semana", fecha, barberos }), label: a.viewWeek, active: vista === "semana" },
      ]}
    />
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
  const chip = (current: boolean) => chipClassName(current);
  return (
    <form method="get" action={base} className="grid gap-3">
      {vista === "dia" ? <input type="hidden" name="vista" value="dia" /> : null}
      {defaultMine ? <input type="hidden" name="barbero" value={ALL_PROFESSIONALS_TOKEN} /> : null}
      {/* "Ver" junto a la fecha: aplica la fecha y los barberos marcados. */}
      <div className="flex items-end gap-2 sm:max-w-sm">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <Label htmlFor="agenda-fecha">{t.barbershop.date}</Label>
          <Input id="agenda-fecha" type="date" name="fecha" defaultValue={fecha} className="min-h-11 w-full min-w-0" />
        </div>
        <Button type="submit" variant="outline" className="min-h-11 shrink-0">
          {a.filter}
        </Button>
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
    </form>
  );
}
