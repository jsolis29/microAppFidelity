import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Insignia: el color nunca va solo (siempre hay texto y, salvo "neutral", un punto de color).
 * Pares medidos en docs/DESIGN.md (todos ≥ 4.5:1).
 */
const badgeVariants = cva("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", {
  variants: {
    tone: {
      neutral: "bg-muted text-muted-foreground ring-border",
      success: "bg-success-soft text-success ring-success/25",
      warning: "bg-warning-soft text-warning ring-warning/25",
      danger: "bg-danger-soft text-danger ring-danger/25",
      info: "bg-info-soft text-info ring-info/25",
    },
  },
  defaultVariants: { tone: "neutral" },
});

type Tone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

const DOT: Record<Tone, string | null> = {
  neutral: null,
  success: "bg-success-dot",
  warning: "bg-warning-dot",
  danger: "bg-danger",
  info: "bg-info",
};

export function Badge({ className, tone, children, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  const dot = DOT[tone ?? "neutral"];
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props}>
      {dot ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} /> : null}
      {children}
    </span>
  );
}

const TEXT: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
};

/** Estado en línea (sin píldora): punto de color + texto, como en las listas agrupadas de citas. */
export function StatusText({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", TEXT[tone], className)}>
      <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", DOT[tone] ?? "bg-muted-foreground")} />
      {children}
    </span>
  );
}

const TONES: Record<string, VariantProps<typeof badgeVariants>["tone"]> = {
  ACTIVE: "success",
  AVAILABLE: "success",
  REDEEMED: "info",
  COMPLETED: "info",
  DRAFT: "neutral",
  INACTIVE: "neutral",
  SUSPENDED: "warning",
  EXPIRED: "warning",
  ARCHIVED: "neutral",
  REVOKED: "danger",
};

export function StatusBadge({ status, label }: { status: string; label: string }) {
  return <Badge tone={TONES[status] ?? "neutral"}>{label}</Badge>;
}
