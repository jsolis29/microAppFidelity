import * as React from "react";
import { cn } from "@/lib/utils";

/** `framed`: la tabla va dentro de una tarjeta marfil (mismo marco que `GroupedList`).
 * `w-0 min-w-full`: si la tabla no cabe se desplaza por dentro; nunca ensancha la página. */
export function Table({ className, framed, ...props }: React.TableHTMLAttributes<HTMLTableElement> & { framed?: boolean }) {
  return (
    <div className={cn("w-0 min-w-full overflow-x-auto", framed && "rounded-lg border border-border bg-surface")}>
      <table className={cn("w-full text-sm", className)} {...props} />
    </div>
  );
}
export function THead(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className="border-b border-border bg-muted/60 text-left text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground" {...props} />;
}
export function TBody(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className="divide-y divide-divider" {...props} />;
}
export function TR({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("hover:bg-muted/40", className)} {...props} />;
}
export function TH({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn("px-4 py-2.5 font-medium", className)} {...props} />;
}
export function TD({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-4 py-3 align-middle", className)} {...props} />;
}
