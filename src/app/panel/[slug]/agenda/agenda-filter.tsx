import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t } from "@/i18n";
import { agendaHref, type AgendaView } from "@/server/modules/barbershop/agenda-week";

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
          current ? "bg-surface text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {label}
      </Link>
    );
  };
  return (
    <nav aria-label={a.viewLabel} className="flex gap-1 rounded-lg bg-muted p-1 sm:max-w-xs">
      {item("dia", a.viewDay)}
      {item("semana", a.viewWeek)}
    </nav>
  );
}

/**
 * Filtro por fecha y por varios barberos (formulario GET: la URL queda compartible, sin JS).
 * Cada barbero marcado va como `barbero=<id>` repetido. "Todos" quita el filtro y conserva vista y fecha.
 */
export function AgendaFilter({
  base,
  vista,
  fecha,
  options,
  selectedIds,
}: {
  base: string;
  vista: AgendaView;
  fecha: string;
  options: { id: string; name: string; active: boolean }[];
  selectedIds: string[];
}) {
  const selected = new Set(selectedIds);
  const summary = selectedIds.length
    ? a.filterShowing.replace("{n}", String(selectedIds.length)).replace("{total}", String(options.length))
    : a.filterAll;
  return (
    <form method="get" action={base} className="grid gap-3">
      {vista === "semana" ? <input type="hidden" name="vista" value="semana" /> : null}
      <div className="grid gap-1.5 sm:max-w-xs">
        <Label htmlFor="agenda-fecha">{t.barbershop.date}</Label>
        <Input id="agenda-fecha" type="date" name="fecha" defaultValue={fecha} className="min-h-11" />
      </div>
      {options.length ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">
            {a.professionalsFilter} <span className="font-normal text-muted-foreground">· {summary}</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            <Link
              href={agendaHref(base, { vista, fecha })}
              aria-current={selectedIds.length === 0 ? "true" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
                selectedIds.length === 0 ? "border-primary bg-ink-soft text-primary" : "bg-surface hover:bg-muted"
              }`}
            >
              {a.allShort}
            </Link>
            {options.map((p) => (
              <label
                key={p.id}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border bg-surface px-4 text-sm transition-colors hover:bg-muted has-checked:border-primary has-checked:bg-ink-soft has-checked:text-primary has-focus-visible:outline-2 has-focus-visible:outline-ring"
              >
                <input type="checkbox" name="barbero" value={p.id} defaultChecked={selected.has(p.id)} className="size-4 accent-primary" />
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
