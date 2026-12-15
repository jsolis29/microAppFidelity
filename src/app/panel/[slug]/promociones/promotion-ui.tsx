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

export function PromotionStatusBadge({ status }: { status: EffectivePromotionStatus }) {
  return <Badge tone={TONE[status]}>{t.promotions.status[status]}</Badge>;
}

/** "Del 1 dic. 2026 al 31 dic. 2026" o "Desde el 1 dic. 2026 (sin fecha de fin)". Fechas de calendario locales. */
export function periodLabel(startDate: string, endDate: string | null): string {
  // Mediodía UTC: la fecha de calendario no cambia al formatear.
  const fmt = (d: string) => formatDate(`${d}T12:00:00Z`, { dateStyle: "medium" }, "UTC");
  return endDate
    ? t.promotions.fromTo.replace("{desde}", fmt(startDate)).replace("{hasta}", fmt(endDate))
    : `${t.promotions.from.replace("{fecha}", fmt(startDate))} (${t.promotions.noEnd})`;
}
