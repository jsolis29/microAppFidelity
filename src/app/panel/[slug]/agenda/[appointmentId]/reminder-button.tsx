"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ExternalLink, Loader2, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";
import { isQuietHours } from "@/server/modules/messaging/send-domain";

const r = t.agenda.reminder;
const NIGHT_DISMISSED_KEY = "selloclub:reminder-night-dismissed";

/**
 * "Enviar recordatorio por WhatsApp" (INC-13). Mismo patrón que el envío de campañas (INC-11): la pestaña se abre
 * DENTRO del toque (`window.open` síncrono, en blanco) y se dirige a wa.me cuando el servidor revalida y devuelve el
 * enlace; si el navegador la bloqueó, queda un botón de respaldo. Entre las 20:00 y las 8:00 del negocio se avisa
 * antes (PRO-RN-29), sin bloquear.
 */
export function ReminderButton({
  timezone,
  opened,
  openAction,
}: {
  timezone: string;
  /** Ya se abrió antes (cambia el texto del botón). */
  opened: boolean;
  openAction: () => Promise<ActionResult<{ url: string }>>;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [, startTransition] = React.useTransition();
  const [fallback, setFallback] = React.useState<string | null>(null);
  const [night, setNight] = React.useState(false);
  const [dontAsk, setDontAsk] = React.useState(false);

  function open() {
    // Dentro del gesto del usuario: si no, el navegador bloquea la pestaña nueva.
    const win = window.open("about:blank", "_blank");
    setFallback(null);
    setBusy(true);
    startTransition(async () => {
      const res = await openAction();
      setBusy(false);
      if (!res.ok) {
        win?.close();
        toast.error(res.error.message);
      } else if (win && !win.closed) {
        win.opener = null;
        win.location.href = res.data.url;
        toast.success(r.openedToast);
      } else {
        setFallback(res.data.url);
      }
      router.refresh();
    });
  }

  function onClick() {
    const dismissed = window.sessionStorage.getItem(NIGHT_DISMISSED_KEY) === "1";
    if (!dismissed && isQuietHours(new Date(), timezone)) {
      setDontAsk(false);
      setNight(true);
      return;
    }
    open();
  }

  function continueAtNight() {
    if (dontAsk) window.sessionStorage.setItem(NIGHT_DISMISSED_KEY, "1");
    setNight(false);
    open();
  }

  return (
    <div className="grid gap-3">
      <div>
        <Button type="button" size="lg" className="w-full [touch-action:manipulation] sm:w-auto" disabled={busy} onClick={onClick}>
          {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MessageCircle aria-hidden />}
          {busy ? r.opening : opened ? r.openAgain : r.open}
        </Button>
      </div>

      {fallback ? (
        <div className="grid gap-2 rounded-md border border-warning/25 bg-warning-soft p-3 text-sm text-warning" role="status">
          <p>{r.openFallback}</p>
          <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
            <a href={fallback} target="_blank" rel="noopener noreferrer" onClick={() => setFallback(null)}>
              <ExternalLink aria-hidden /> {r.openFallbackLink}
            </a>
          </Button>
        </div>
      ) : null}

      <AlertDialog.Root open={night} onOpenChange={(v) => !v && setNight(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-border bg-surface p-6 shadow-xl">
            <AlertDialog.Title className="type-title text-xl">{r.night.title}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">{r.night.body}</AlertDialog.Description>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5 accent-primary" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
              {r.night.dontAsk}
            </label>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" size="lg">
                  {r.night.wait}
                </Button>
              </AlertDialog.Cancel>
              <Button type="button" size="lg" onClick={continueAtNight}>
                <MessageCircle aria-hidden /> {r.night.continue}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
