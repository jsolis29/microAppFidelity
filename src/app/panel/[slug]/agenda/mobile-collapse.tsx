"use client";

import { ChevronDown, SlidersHorizontal } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Colapsa su contenido SOLO en móvil tras un botón (p. ej. el filtro de profesionales), para no llenar la parte de
 * arriba. En escritorio (md+) el envoltorio desaparece (`display:contents`) y el contenido se muestra siempre, tal cual.
 */
export function MobileCollapse({ label, summary, children }: { label: string; summary?: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="md:contents">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 text-sm md:hidden"
      >
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <SlidersHorizontal className="size-4 shrink-0" aria-hidden />
          {label}
          {summary ? <span className="truncate font-normal text-muted-foreground">· {summary}</span> : null}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      <div className={cn(open ? "block" : "hidden", "md:contents")}>{children}</div>
    </div>
  );
}
