"use client";

import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";

/**
 * Selector de fecha de la agenda: al elegir una fecha navega de inmediato (sin botón "Ver"), conservando la vista y el
 * filtro de barberos. La URL sigue siendo compartible. Los barberos se aplican con sus propios enlaces (AgendaFilter).
 */
export function AgendaDateNav({ base, vista, barberos, fecha }: { base: string; vista: "dia" | "semana"; barberos: string[]; fecha: string }) {
  const router = useRouter();

  function go(date: string) {
    if (!date) return;
    const params = new URLSearchParams();
    if (vista === "dia") params.set("vista", "dia");
    params.set("fecha", date);
    for (const b of barberos) params.append("barbero", b);
    router.push(`${base}?${params.toString()}`);
  }

  return (
    <div className="grid gap-1.5">
      <label htmlFor="agenda-fecha" className="type-eyebrow">
        {t.barbershop.date}
      </label>
      <Input id="agenda-fecha" type="date" defaultValue={fecha} onChange={(e) => go(e.currentTarget.value)} className="h-9 min-h-9 w-full min-w-0 text-xs sm:w-auto" />
    </div>
  );
}
