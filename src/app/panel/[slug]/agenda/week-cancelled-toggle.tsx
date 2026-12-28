"use client";

import { Eye, EyeOff } from "lucide-react";
import * as React from "react";
import { t } from "@/i18n";

const a = t.agenda;

/**
 * Envuelve la rejilla de la semana y ofrece "Ocultar canceladas". No quita nada del servidor: solo esconde
 * (vía `data-hide-cancelled` + CSS) las citas marcadas con `data-cancelled`, para que el día se vea más limpio.
 */
export function WeekCancelledToggle({ cancelledCount, children }: { cancelledCount: number; children: React.ReactNode }) {
  const [hidden, setHidden] = React.useState(false);

  return (
    <div className="grid gap-3">
      {cancelledCount > 0 ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setHidden((v) => !v)}
            aria-pressed={hidden}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
          >
            {hidden ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
            {hidden ? a.showCancelled : a.hideCancelledCount.replace("{n}", String(cancelledCount))}
          </button>
        </div>
      ) : null}
      <div data-hide-cancelled={hidden ? "true" : undefined}>{children}</div>
    </div>
  );
}
