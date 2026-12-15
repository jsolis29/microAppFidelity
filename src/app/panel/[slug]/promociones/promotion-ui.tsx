import { Badge } from "@/components/ui/badge";
import { formatDate, t } from "@/i18n";
import type { EffectivePromotionStatus } from "@/server/modules/promotions/domain";

const TONE: Record<EffectivePromotionStatus, "success" | "info" | "warning" | "neutral"> = {
  ACTIVE: "success",
  SCHEDULED: "info",
  PAUSED: "warning",
  DRAFT: "neutral",
  ENDED: "neutral",
};

/**
 * Controles de los formularios de promociones: 44 px de alto y texto de 16 px en el celular (evita el zoom de
 * iOS), 14 px desde `sm`. Se aplica en el <form> para no tocar los componentes compartidos.
 */
export const PROMO_FORM_CONTROLS =
  "[&_input:not([type=checkbox]):not([type=hidden])]:h-11 [&_input]:text-base sm:[&_input]:text-sm " +
  "[&_select]:h-11 [&_select]:text-base sm:[&_select]:text-sm [&_textarea]:text-base sm:[&_textarea]:text-sm";

export function PromotionStatusBadge({ status }: { status: EffectivePromotionStatus }) {
  return <Badge tone={TONE[status]}>{t.promotions.status[status]}</Badge>;
}

/** Fecha de calendario "AAAA-MM-DD" con formato corto (mediodía UTC: el día no cambia al formatear). */
export function formatDay(d: string): string {
  return formatDate(`${d}T12:00:00Z`, { dateStyle: "medium" }, "UTC");
}

/** "Del 1 dic 2026 al 31 dic 2026" o "Desde el 1 dic 2026 (sin fecha de fin)". */
export function periodLabel(startDate: string, endDate: string | null): string {
  const fmt = formatDay;
  return endDate
    ? t.promotions.fromTo.replace("{desde}", fmt(startDate)).replace("{hasta}", fmt(endDate))
    : `${t.promotions.from.replace("{fecha}", fmt(startDate))} (${t.promotions.noEnd})`;
}
