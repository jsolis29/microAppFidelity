"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Loader2, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";
import type { PrepareResult } from "@/server/modules/messaging/campaign-send";
import { MAX_RECIPIENTS_PER_CAMPAIGN, sendCountText } from "@/server/modules/messaging/send-domain";
import type { Reach } from "../../segmentos/reach-summary";

const s = t.send;

export interface PrepareProps {
  /** Server Action ya ligada a la campaña; null si el borrador todavía no se guardó. */
  action: (() => Promise<ActionResult<PrepareResult>>) | null;
  /** Detalle de la campaña preparada. */
  detailHref: string | null;
  /** El borrador guardado ya no es válido (INC-10 N-1): no se prepara hasta corregirlo. */
  blockedReason: string | null;
}

/**
 * "Preparar envío" (PRO-08, PRO-RN-14) con confirmación que muestra los conteos en vivo y el tope de 100. El servidor
 * vuelve a calcular todo al preparar; el aviso final dice cuántos se prepararon y cuántos quedaron fuera.
 */
export function PrepareButton({ action, detailHref, blockedReason, dirty, reach }: PrepareProps & { dirty: boolean; reach: Reach }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const empty = reach.contactables === 0;
  const reason = !action
    ? s.prepareNewFirst
    : dirty
      ? s.prepareSaveFirst
      : blockedReason
        ? t.campaigns.needsChanges.replace("{error}", blockedReason)
        : empty
          ? t.segments.emptySuggestion
          : null;
  const disabled = !action || dirty || !!blockedReason || empty;
  const willPrepare = Math.min(reach.contactables, MAX_RECIPIENTS_PER_CAMPAIGN);
  const leftOut = reach.contactables - willPrepare;

  function confirm() {
    if (!action) return;
    startTransition(async () => {
      const r = await action();
      if (!r.ok) {
        toast.error(r.error.message);
        setOpen(false);
        return;
      }
      const d = r.data;
      if (d.alreadyPrepared) toast.info(s.preparedAlready);
      else if (d.leftOut)
        toast.warning(
          s.preparedLeftOut
            .replace("{n}", String(d.prepared))
            .replace("{fuera}", String(d.leftOut))
            .replace("{max}", String(MAX_RECIPIENTS_PER_CAMPAIGN)),
          { duration: 10_000 },
        );
      else toast.success(sendCountText("prepared", d.prepared));
      setOpen(false);
      if (detailHref) router.push(detailHref);
    });
  }

  return (
    <div className="grid gap-1 sm:max-w-sm">
      <AlertDialog.Root open={open} onOpenChange={(v) => !pending && setOpen(v)}>
        <AlertDialog.Trigger asChild>
          <Button type="button" size="lg" variant="accent" className="w-full sm:w-auto" disabled={disabled} aria-describedby="prepare-note">
            <Send aria-hidden /> {t.campaigns.prepare}
            {!disabled ? ` (${willPrepare})` : null}
          </Button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-border bg-surface p-6 shadow-xl">
            <AlertDialog.Title className="type-title text-xl">{sendCountText("prepareConfirmTitle", willPrepare)}</AlertDialog.Title>
            <AlertDialog.Description asChild>
              <div className="grid gap-2 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">
                  {s.prepareConfirmCounts.replace("{segmento}", String(reach.segment)).replace("{contactables}", String(reach.contactables))}
                </p>
                <p>{s.prepareConfirmBody}</p>
                {leftOut > 0 ? (
                  <p className="rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-warning">
                    {s.prepareConfirmCap.replace("{max}", String(MAX_RECIPIENTS_PER_CAMPAIGN)).replace("{n}", String(leftOut))}
                  </p>
                ) : null}
              </div>
            </AlertDialog.Description>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" size="lg" disabled={pending}>
                  {t.common.cancel}
                </Button>
              </AlertDialog.Cancel>
              <Button type="button" size="lg" onClick={confirm} disabled={pending}>
                {pending ? (
                  <>
                    <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> {s.preparing}
                  </>
                ) : (
                  s.prepareConfirm
                )}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      <div id="prepare-note" className="grid gap-1 text-xs text-muted-foreground">
        {reason ? <p>{reason}</p> : <p>{s.prepareHint}</p>}
      </div>
    </div>
  );
}
