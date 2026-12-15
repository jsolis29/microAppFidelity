"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Check, ExternalLink, Loader2, MessageCircle, SkipForward, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { CampaignRecipientExclusion } from "@/generated/prisma/enums";
import type { ActionResult } from "@/server/lib/errors";
import type { OpenResult } from "@/server/modules/messaging/campaign-send";
import { isQuietHours, type RecipientStatus } from "@/server/modules/messaging/send-domain";

const s = t.send;
const NIGHT_DISMISSED_KEY = "selloclub:send-night-dismissed";

export interface RecipientRow {
  id: string;
  profileId: string;
  firstName: string;
  maskedPhone: string;
  status: RecipientStatus;
  excludedReason: CampaignRecipientExclusion | null;
  undoSecondsLeft: number;
}

type IdAction<T> = (recipientId: string) => Promise<ActionResult<T>>;

const TONE: Record<RecipientStatus, "neutral" | "info" | "success" | "warning" | "danger"> = {
  PENDING: "neutral",
  OPENED: "info",
  MARKED_SENT: "success",
  SKIPPED: "neutral",
  EXCLUDED: "warning",
};

/** Siguiente destinatario por decidir después de `id` (F-PRO-2: el foco pasa al siguiente). */
function nextActionable(rows: RecipientRow[], id: string): string | null {
  const i = rows.findIndex((r) => r.id === id);
  const after = [...rows.slice(i + 1), ...rows.slice(0, Math.max(i, 0))];
  return after.find((r) => r.status === "PENDING" || r.status === "OPENED")?.id ?? null;
}

/**
 * Lista del envío manual (F-PRO-2, PRO-09). Cada acción es individual (no hay "marcar todos", PRO-RN-16).
 *
 * "Abrir WhatsApp": la pestaña se abre DENTRO del toque (`window.open` síncrono, en blanco) para que el navegador no la
 * bloquee, y se dirige al enlace cuando el servidor lo devuelve (después de revalidar). Si el navegador la bloqueó, se
 * muestra el enlace como botón de respaldo (§2.6). Si el cliente ya no es contactable, se cierra la pestaña y se avisa.
 */
export function RecipientList({
  recipients,
  timezone,
  canOperate,
  canCorrect,
  customerBase,
  openAction,
  markAction,
  skipAction,
  undoAction,
}: {
  recipients: RecipientRow[];
  timezone: string;
  /** Abrir: promoción vigente y campaña preparada (PRO-RN-03). */
  canOperate: boolean;
  /** Lo envié, saltar y deshacer: campaña preparada (se permiten en pausa: revisión PO B-1). */
  canCorrect: boolean;
  customerBase: string;
  openAction: IdAction<OpenResult>;
  markAction: IdAction<{ changed: boolean }>;
  skipAction: IdAction<{ changed: boolean }>;
  undoAction: IdAction<{ status: string }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [, startTransition] = React.useTransition();
  const [fallback, setFallback] = React.useState<{ id: string; url: string } | null>(null);
  const [nightFor, setNightFor] = React.useState<RecipientRow | null>(null);
  const [dontAsk, setDontAsk] = React.useState(false);
  const focusNext = React.useRef<string | null>(null);

  // Segundos transcurridos desde que llegó esta lista (la base calculó `undoSecondsLeft` al cargarla).
  const latest = React.useRef(recipients);
  const [clock, setClock] = React.useState({ list: recipients, elapsed: 0 });
  React.useEffect(() => {
    latest.current = recipients;
  }, [recipients]);
  React.useEffect(() => {
    const id = setInterval(
      () => setClock((c) => (c.list === latest.current ? { list: c.list, elapsed: c.elapsed + 5 } : { list: latest.current, elapsed: 5 })),
      5_000,
    );
    return () => clearInterval(id);
  }, []);
  const elapsed = clock.list === recipients ? clock.elapsed : 0;

  React.useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`[data-recipient="${id}"] [data-primary]`)?.focus();
  }, [recipients]);

  function run<T>(r: RecipientRow, action: IdAction<T>, done: (data: T) => void) {
    setBusy(r.id);
    startTransition(async () => {
      const res = await action(r.id);
      setBusy(null);
      if (!res.ok) toast.error(res.error.message);
      else done(res.data);
      router.refresh();
    });
  }

  function open(r: RecipientRow) {
    // Dentro del gesto del usuario: si no, el navegador bloquea la pestaña nueva.
    const win = window.open("about:blank", "_blank");
    setFallback(null);
    setBusy(r.id);
    startTransition(async () => {
      const res = await openAction(r.id);
      setBusy(null);
      if (!res.ok) {
        win?.close();
        toast.error(res.error.message);
      } else if (!res.data.opened) {
        win?.close();
        toast.warning(s.excludedNow.replace("{motivo}", res.data.message));
      } else if (win && !win.closed) {
        win.opener = null;
        win.location.href = res.data.url;
      } else {
        setFallback({ id: r.id, url: res.data.url });
      }
      router.refresh();
    });
  }

  function onOpenClick(r: RecipientRow) {
    // PRO-RN-29: entre las 20:00 y las 8:00 del negocio se avisa antes (se puede ignorar).
    const dismissed = typeof window !== "undefined" && window.sessionStorage.getItem(NIGHT_DISMISSED_KEY) === "1";
    if (!dismissed && isQuietHours(new Date(), timezone)) {
      setDontAsk(false);
      setNightFor(r);
      return;
    }
    open(r);
  }

  function continueAtNight() {
    const r = nightFor;
    if (!r) return;
    if (dontAsk) window.sessionStorage.setItem(NIGHT_DISMISSED_KEY, "1");
    setNightFor(null);
    open(r);
  }

  return (
    <>
      <ul className="grid gap-3">
        {recipients.map((r) => {
          const isBusy = busy === r.id;
          const undoLeft = r.undoSecondsLeft - elapsed;
          const canUndo = canCorrect && (r.status === "MARKED_SENT" || r.status === "SKIPPED") && undoLeft > 0;
          return (
            <li key={r.id} data-recipient={r.id} className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:p-4" aria-busy={isBusy}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid min-w-0">
                  <Link
                    href={`${customerBase}/${r.profileId}`}
                    className="inline-flex min-h-11 items-center truncate text-base font-semibold hover:underline"
                    aria-label={s.viewCustomer.replace("{nombre}", r.firstName)}
                  >
                    {r.firstName}
                  </Link>
                  <span className="text-sm tabular-nums text-muted-foreground">{r.maskedPhone}</span>
                </div>
                <Badge tone={TONE[r.status]}>{s.status[r.status]}</Badge>
              </div>

              {r.status === "EXCLUDED" && r.excludedReason ? <p className="text-sm text-muted-foreground">{s.excludedReason[r.excludedReason]}</p> : null}
              {r.status === "OPENED" ? <p className="text-sm font-medium">{s.sentQuestion}</p> : null}

              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                {r.status === "PENDING" ? (
                  <>
                    <Button
                      type="button"
                      size="lg"
                      data-primary
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={!canOperate || isBusy}
                      onClick={() => onOpenClick(r)}
                    >
                      {isBusy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MessageCircle aria-hidden />}
                      {isBusy ? s.opening : s.open}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={!canCorrect || isBusy}
                      onClick={() => {
                        focusNext.current = nextActionable(recipients, r.id);
                        run(r, skipAction, () => toast(s.skippedToast));
                      }}
                    >
                      <SkipForward aria-hidden /> {s.skip}
                    </Button>
                  </>
                ) : null}

                {r.status === "OPENED" ? (
                  <>
                    <Button
                      type="button"
                      size="lg"
                      data-primary
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={!canCorrect || isBusy}
                      onClick={() => {
                        focusNext.current = nextActionable(recipients, r.id);
                        run(r, markAction, () => toast.success(s.markedToast));
                      }}
                    >
                      <Check aria-hidden /> {s.markSent}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={!canCorrect || isBusy}
                      onClick={() => {
                        focusNext.current = nextActionable(recipients, r.id);
                        run(r, skipAction, () => toast(s.skippedToast));
                      }}
                    >
                      <SkipForward aria-hidden /> {s.skip}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant="ghost"
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={!canOperate || isBusy}
                      onClick={() => onOpenClick(r)}
                    >
                      <MessageCircle aria-hidden /> {s.openAgain}
                    </Button>
                  </>
                ) : null}

                {canUndo ? (
                  <div className="grid gap-1">
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      className="w-full [touch-action:manipulation] sm:w-auto"
                      disabled={isBusy}
                      onClick={() => run(r, undoAction, () => toast(s.undoneToast))}
                    >
                      <Undo2 aria-hidden /> {s.undo}
                    </Button>
                    <p className="text-xs text-muted-foreground">{s.undoHint}</p>
                  </div>
                ) : null}
              </div>

              {fallback?.id === r.id ? (
                <div className="grid gap-2 rounded-md border border-warning/25 bg-warning-soft p-3 text-sm text-warning" role="status">
                  <p>{s.openFallback}</p>
                  <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
                    <a href={fallback.url} target="_blank" rel="noopener noreferrer" onClick={() => setFallback(null)}>
                      <ExternalLink aria-hidden /> {s.openFallbackLink.replace("{nombre}", r.firstName)}
                    </a>
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* PRO-RN-29: aviso de horario, se puede ignorar ("Abrir de todos modos"). */}
      <AlertDialog.Root open={nightFor !== null} onOpenChange={(v) => !v && setNightFor(null)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-border bg-surface p-6 shadow-xl">
            <AlertDialog.Title className="type-title text-xl">{s.night.title}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">{s.night.body}</AlertDialog.Description>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5 accent-primary" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
              {s.night.dontAsk}
            </label>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" size="lg">
                  {s.night.wait}
                </Button>
              </AlertDialog.Cancel>
              <Button type="button" size="lg" onClick={continueAtNight}>
                <MessageCircle aria-hidden /> {s.night.continue}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
