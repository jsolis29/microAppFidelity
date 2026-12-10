import Link from "next/link";
import * as React from "react";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="type-display text-4xl">{title}</h1>
        {description ? <p className="mt-2 max-w-prose text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-input bg-surface px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-muted-foreground [&_svg]:size-8">{icon}</div> : null}
      <p className="type-title text-lg">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/**
 * Cifras en una sola hoja con divisiones finas, como un libro de registro,
 * en vez de una tarjeta por número. Usar dentro de <StatGrid>.
 */
export function StatGrid({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border", className)}>{children}</div>;
}

export function StatCard({ label, value, hint, icon }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ReactNode }) {
  return (
    <div className="bg-surface p-4">
      <div className="flex items-start justify-between gap-2 text-sm text-muted-foreground">
        <span>{label}</span>
        {icon ? <span className="mt-0.5 [&_svg]:size-4">{icon}</span> : null}
      </div>
      <div className="type-display mt-2 text-4xl">{value}</div>
      {hint ? <div className="mt-1.5 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export function Alert({ tone = "info", children, className }: { tone?: "info" | "danger" | "warning" | "success"; children: React.ReactNode; className?: string }) {
  const tones = {
    info: "border-blue-200 bg-blue-50 text-blue-900",
    danger: "border-red-200 bg-red-50 text-red-900",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    success: "border-green-200 bg-green-50 text-green-900",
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
  const cls = "rounded-md border border-input bg-surface px-3 py-1.5 text-sm hover:bg-muted";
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
