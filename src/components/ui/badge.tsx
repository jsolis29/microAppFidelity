import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", {
  variants: {
    tone: {
      neutral: "bg-muted text-zinc-700 ring-zinc-200",
      success: "bg-green-50 text-green-700 ring-green-200",
      warning: "bg-amber-50 text-amber-800 ring-amber-200",
      danger: "bg-red-50 text-red-700 ring-red-200",
      info: "bg-blue-50 text-blue-700 ring-blue-200",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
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
