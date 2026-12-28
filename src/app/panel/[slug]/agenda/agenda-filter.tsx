import Link from "next/link";
import { chipClassName, SegmentedNav } from "@/components/ui/misc";
import { t } from "@/i18n";
import { agendaHref, type AgendaView } from "@/server/modules/barbershop/agenda-week";
import { agendaFilterParam, isMyAppointmentsFilter } from "@/server/modules/barbershop/links";

const a = t.agenda;

/** Cambio entre vista de día y de semana; conserva fecha y barberos. */
export function AgendaViewSwitch({ base, vista, fecha, barberos }: { base: string; vista: AgendaView; fecha: string; barberos: string[] }) {
  return (
    <div className="grid gap-1.5">
      <span aria-hidden className="type-eyebrow">
        {a.viewShort}
      </span>
      <SegmentedNav
        label={a.viewLabel}
        className="h-9 w-fit gap-0.5 p-0.5 [&>a]:h-full [&>a]:min-h-0 [&>a]:flex-none [&>a]:px-3 [&>a]:text-xs"
        items={[
          { key: "dia", href: agendaHref(base, { vista: "dia", fecha, barberos }), label: a.viewDay, active: vista === "dia" },
          { key: "semana", href: agendaHref(base, { vista: "semana", fecha, barberos }), label: a.viewWeek, active: vista === "semana" },
        ]}
      />
    </div>
  );
}

/**
 * Filtro por barberos (enlaces GET: la URL queda compartible). Cada barbero es un chip que se activa o desactiva al
 * tocarlo y aplica de inmediato (sin botón "Ver"), conservando vista y fecha. "Todos" quita el filtro.
 * INC-14: "Mis citas" (solo si el usuario tiene un barbero vinculado) filtra por su barbero. Para quien abre por
 * defecto en "Mis citas", "Todos" y el estado vacío llevan `barbero=todos`.
 */
export function AgendaFilter({
  base,
  vista,
  fecha,
  options,
  selectedIds,
  myProfessionalId = null,
  defaultMine = false,
  className,
}: {
  base: string;
  vista: AgendaView;
  fecha: string;
  options: { id: string; name: string; active: boolean }[];
  selectedIds: string[];
  myProfessionalId?: string | null;
  defaultMine?: boolean;
  className?: string;
}) {
  if (!options.length) return null;
  const selected = new Set(selectedIds);
  const mine = isMyAppointmentsFilter(selectedIds, myProfessionalId);
  const summary = mine
    ? a.filterMine
    : selectedIds.length
      ? a.filterShowing.replace("{n}", String(selectedIds.length)).replace("{total}", String(options.length))
      : a.filterAll;
  // Chips compactos, a la misma altura que el conmutador de vista (36px).
  const chip = (current: boolean) => chipClassName(current, "min-h-9 px-3 text-xs");
  // Al tocar un barbero se suma o se quita del filtro actual (multiselección), conservando vista y fecha.
  const toggleHref = (id: string) => {
    const next = selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
    return agendaHref(base, { vista, fecha, barberos: agendaFilterParam(next, defaultMine) });
  };
  return (
    <fieldset className={`grid gap-1.5 ${className ?? ""}`}>
      <legend className="type-eyebrow">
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
        {options.map((p) => {
          const on = selected.has(p.id);
          return (
            <Link key={p.id} href={toggleHref(p.id)} aria-pressed={on} className={chip(on)}>
              {p.name}
              {!p.active ? <span className="font-normal text-muted-foreground"> ({a.inactiveProfessional.toLowerCase()})</span> : null}
            </Link>
          );
        })}
      </div>
    </fieldset>
  );
}
