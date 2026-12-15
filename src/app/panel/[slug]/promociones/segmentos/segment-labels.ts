import { t } from "@/i18n";

export type SegmentKindKey = keyof typeof t.segments.kinds;

/** Descripción del segmento con sus parámetros: "Vinieron al menos 3 días distintos en los últimos 90 días." */
export function segmentHint(kind: SegmentKindKey, p: { days?: number; minDays?: number; maxMissing?: number }): string {
  return t.segments.kinds[kind].hint
    .replace("{f}", String(p.minDays ?? ""))
    .replace("{n}", String(p.minDays ?? ""))
    .replace("{d}", String(p.days ?? ""))
    .replace("{k}", String(p.maxMissing ?? ""));
}

/** Segmento sugerido por el tipo de promoción (PO §2.1): Frecuencia → Frecuentes, Te extrañamos → Inactivos. */
export function suggestedSegment(template: string): SegmentKindKey {
  return template === "FREQUENCY" ? "FREQUENT" : template === "INACTIVE" ? "INACTIVE" : "ALL";
}
