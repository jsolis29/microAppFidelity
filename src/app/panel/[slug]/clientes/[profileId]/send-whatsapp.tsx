"use client";

import { ExternalLink, Loader2, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/server/lib/errors";

/**
 * "Enviar por WhatsApp" el enlace permanente de una tarjeta. Mismo patrón que el recordatorio de cita (INC-13): la
 * pestaña se abre DENTRO del toque (`window.open` síncrono, en blanco) y se dirige a wa.me cuando el servidor devuelve
 * el enlace; si el navegador la bloqueó, queda un botón de respaldo.
 */
export function SendCardWhatsApp({ openAction }: { openAction: () => Promise<ActionResult<{ url: string }>> }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [, startTransition] = React.useTransition();
  const [fallback, setFallback] = React.useState<string | null>(null);

  function onClick() {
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
        toast.success("Abriendo WhatsApp…");
      } else {
        setFallback(res.data.url);
      }
      router.refresh();
    });
  }

  return (
    <div className="grid gap-2">
      <Button type="button" variant="outline" size="sm" className="[touch-action:manipulation]" disabled={busy} onClick={onClick}>
        {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MessageCircle aria-hidden />}
        Enviar por WhatsApp
      </Button>
      {fallback ? (
        <div className="grid gap-2 rounded-md border border-warning/25 bg-warning-soft p-3 text-sm text-warning" role="status">
          <p>No se pudo abrir la pestaña. Usa este botón:</p>
          <Button asChild size="sm" variant="outline">
            <a href={fallback} target="_blank" rel="noopener noreferrer" onClick={() => setFallback(null)}>
              <ExternalLink aria-hidden /> Abrir WhatsApp
            </a>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
