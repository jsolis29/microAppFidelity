import Link from "next/link";
import * as React from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Etiqueta en versalitas de latón sobre el título (p. ej. la fecha). */
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? <p className="type-eyebrow mb-1.5">{eyebrow}</p> : null}
        <h1 className="type-display text-[2.125rem] sm:text-4xl">{title}</h1>
        {description ? <p className="mt-2 max-w-prose text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-input/60 bg-surface px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-muted-foreground [&_svg]:size-8">{icon}</div> : null}
      <p className="type-title text-xl">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/**
 * Cifras en una sola hoja con divisiones finas, como un libro de registro,
 * en vez de una tarjeta por número. Usar dentro de <StatGrid>.
 * `tone="dark"` (en StatGrid y en cada StatCard): bloque carbón con cifras en Fraunces (inicio del panel); la cifra `highlight` va en latón claro.
 */
export function StatGrid({ className, children, tone = "light" }: { className?: string; children: React.ReactNode; tone?: "light" | "dark" }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden",
        tone === "dark" ? "rounded-card bg-charcoal-line text-primary-foreground" : "rounded-lg border bg-border",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  highlight,
  tone = "light",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  highlight?: boolean;
  /** Igual que el de su <StatGrid>. */
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  return (
    <div className={cn("p-4", dark ? "bg-primary" : "bg-surface")}>
      <div className={cn("flex items-start justify-between gap-2 text-sm", dark ? "text-charcoal-muted" : "text-muted-foreground")}>
        <span>{label}</span>
        {icon ? <span className="mt-0.5 [&_svg]:size-4">{icon}</span> : null}
      </div>
      <div className={cn("type-display mt-2 text-[2rem] leading-none", highlight && (dark ? "text-brass-light" : "text-brass"))}>{value}</div>
      {hint ? <div className={cn("mt-1.5 text-xs", dark ? "text-charcoal-muted" : "text-muted-foreground")}>{hint}</div> : null}
    </div>
  );
}

/**
 * Lista agrupada ("menú"): una tarjeta con filas separadas por divisiones finas.
 * Usar con <ul>/<ol> como hijo directo de las filas (`as`).
 */
export function GroupedList({ className, children, as: Tag = "ul", ...rest }: { className?: string; children: React.ReactNode; as?: "ul" | "ol" } & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={cn("divide-y divide-divider overflow-hidden rounded-lg border border-border bg-surface", className)} {...rest}>
      {children}
    </Tag>
  );
}

/**
 * Chip seleccionable (filtros, servicio/barbero, hora): píldora de 44px; la seleccionada lleva borde de
 * latón, fondo `brass-soft` y negrita (no solo color). Para <button> o <Link>.
 */
export function chipClassName(selected: boolean, className?: string) {
  return cn(
    "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-sm font-medium transition-colors",
    selected ? "border-brass bg-brass-soft font-semibold text-foreground" : "border-border bg-surface hover:bg-muted",
    className,
  );
}

/**
 * Selector segmentado por enlaces (vista día/semana, rangos de fechas): pista `muted` con el
 * segmento activo en carbón. Cada segmento mide 44px de alto. `current` = "page" o "true" (aria-current).
 */
export function SegmentedNav({
  label,
  items,
  current = "page",
  className,
}: {
  label: string;
  items: { key: string | number; href: string; label: React.ReactNode; active: boolean }[];
  current?: "page" | "true";
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn("flex gap-1 rounded-lg border border-border bg-muted p-1", className)}>
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={it.active ? current : undefined}
          className={cn(
            "flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors",
            it.active ? "bg-primary font-semibold text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-surface hover:text-foreground",
          )}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

export function Alert({ tone = "info", children, className }: { tone?: "info" | "danger" | "warning" | "success"; children: React.ReactNode; className?: string }) {
  const tones = {
    info: "border-info/25 bg-info-soft text-info",
    danger: "border-danger/25 bg-danger-soft text-danger",
    warning: "border-warning/25 bg-warning-soft text-warning",
    success: "border-success/25 bg-success-soft text-success",
  };
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-md border px-4 py-3 text-sm", tones[tone], className)}>
      {children}
    </div>
  );
}

/** Paginación por query string, preservando los filtros actuales. */
export function Pagination({ page, pageCount, basePath, params }: { page: number; pageCount: number; basePath: string; params: Record<string, string | undefined> }) {
  if (pageCount <= 1) return null;
  const href = (p: number) => {
    const qs = new URLSearchParams(Object.entries({ ...params, page: String(p) }).filter(([, v]) => v) as [string, string][]);
    return `${basePath}?${qs}`;
  };
  const cls = "inline-flex min-h-11 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium hover:bg-muted";
  return (
    <nav aria-label="Paginación" className="mt-4 flex items-center justify-between text-sm">
      <span className="text-muted-foreground">
        Página {page} de {pageCount}
      </span>
      <div className="flex gap-2">
        {page > 1 ? <Link className={cls} href={href(page - 1)}>Anterior</Link> : null}
        {page < pageCount ? <Link className={cls} href={href(page + 1)}>Siguiente</Link> : null}
      </div>
    </nav>
  );
}
