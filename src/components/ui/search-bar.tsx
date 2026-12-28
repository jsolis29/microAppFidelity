import type * as React from "react";
import { Search } from "lucide-react";
import { Button } from "./button";
import { Input, Select } from "./input";

/** Barra de búsqueda y filtros por GET (funciona sin JS; los filtros quedan en la URL). */
export function SearchBar({
  action,
  q,
  placeholder,
  filters = [],
  trailing,
}: {
  action: string;
  q?: string;
  placeholder: string;
  filters?: { name: string; value?: string; label: string; options: { value: string; label: string }[] }[];
  /** Acción extra a la derecha de "Buscar" (p. ej. un botón para crear). Debe ser type="button": no envía el formulario. */
  trailing?: React.ReactNode;
}) {
  return (
    <form action={action} method="get" role="search" className="mb-4 flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input name="q" defaultValue={q} placeholder={placeholder} aria-label={placeholder} className="pl-9" />
      </div>
      {filters.map((f) => (
        <Select key={f.name} name={f.name} defaultValue={f.value ?? ""} aria-label={f.label} className="sm:w-48">
          <option value="">{f.label}: todos</option>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      ))}
      <Button type="submit" variant="outline">Buscar</Button>
      {trailing}
    </form>
  );
}

export function sp(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}
