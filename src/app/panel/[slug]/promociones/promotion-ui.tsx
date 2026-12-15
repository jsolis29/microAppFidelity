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
