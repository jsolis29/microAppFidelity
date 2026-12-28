"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { agendaRevisionAction } from "./actions";

type RevisionInput = {
  view: "semana" | "dia";
  date?: string;
  professionalIds?: string[];
  explicitAll?: boolean;
};

/**
 * Mantiene la agenda al día sin recargar la página: cada pocos segundos consulta una huella ligera del rango visible
 * y, si cambió (entró o cambió una cita), hace un refresco suave (`router.refresh()`) que vuelve a pedir solo los
 * datos del servidor y reconcilia la vista; el estado del cliente (diálogos abiertos, scroll) se conserva.
 *
 * Solo refresca cuando hay un cambio real, y únicamente con la pestaña visible, para no gastar en consultas de balde.
 */
export function AgendaAutoRefresh({ slug, input, intervalMs = 15000 }: { slug: string; input: RevisionInput; intervalMs?: number }) {
  const router = useRouter();
  // Clave estable del alcance mostrado: si cambia (otra semana, otro filtro), se reinicia la huella.
  const scopeKey = JSON.stringify([input.view, input.date ?? null, [...(input.professionalIds ?? [])].sort(), Boolean(input.explicitAll)]);

  React.useEffect(() => {
    let active = true;
    // null hasta la primera lectura: la primera nunca refresca (solo fija la huella de partida).
    let lastRev: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      try {
        const r = await agendaRevisionAction(slug, input);
        if (!active || !r.ok) return;
        const rev = r.data.rev;
        if (lastRev !== null && rev !== lastRev) router.refresh();
        lastRev = rev;
      } catch {
        // Un fallo puntual de red no debe romper la vista: se reintenta en el siguiente ciclo.
      }
    }

    function schedule() {
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") await check();
        if (active) schedule();
      }, intervalMs);
    }

    // Al volver a la pestaña, comprueba de inmediato (sin esperar el ciclo).
    function onVisible() {
      if (document.visibilityState === "visible") void check();
    }

    schedule();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // scopeKey agrupa los campos de `input` que importan; router/intervalMs son estables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, scopeKey, intervalMs, router]);

  return null;
}
