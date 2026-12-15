import { Alert, GroupedList } from "@/components/ui/misc";
import { t } from "@/i18n";
import { EXCLUSION_REASONS, type ExclusionReason } from "@/server/modules/messaging/segments-domain";

const s = t.segments;

export interface Reach {
  segment: number;
  contactables: number;
  excluded: Record<ExclusionReason, number>;
  noConsentWithdrawn: number;
}

/**
 * Segmento y contactables con el desglose de exclusiones (PRO-05, PRO-RN-05) y la sugerencia del PO cuando hay 0
 * contactables (§2.6). Sin estado: la usan la página de segmentos (servidor) y el compositor de campañas (cliente).
 */
export function ReachSummary({ reach, headingId }: { reach: Reach; headingId?: string }) {
  const excludedTotal = EXCLUSION_REASONS.reduce((n, r) => n + reach.excluded[r], 0);
  const Heading = headingId ? "h2" : "h3";
  return (
    <div className="grid gap-4">
      {/* Mismo aspecto que <StatGrid> claro, pero como lista de definiciones (dt/dd). */}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
        <div className="bg-surface p-4">
          <dt className="text-sm text-muted-foreground">{s.segmentCount}</dt>
          <dd className="type-display mt-2 text-[2rem] leading-none tabular-nums">{reach.segment}</dd>
        </div>
        <div className="bg-surface p-4">
          <dt className="text-sm text-muted-foreground">{s.contactableCount}</dt>
          <dd className="type-display mt-2 text-[2rem] leading-none tabular-nums text-brass">{reach.contactables}</dd>
        </div>
      </dl>

      {reach.segment === 0 ? (
        <Alert>{s.noMembers}</Alert>
      ) : excludedTotal === 0 ? (
        <p className="text-sm text-muted-foreground">{s.excludedNone}</p>
      ) : (
        <div className="grid gap-2">
          <Heading id={headingId} className="text-sm font-medium">
            {s.excludedTitle.replace("{n}", String(excludedTotal))}
          </Heading>
          <GroupedList>
            {EXCLUSION_REASONS.map((r) => (
              <li key={r} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="grid gap-0.5">
                  <span>{s.reasons[r]}</span>
                  {r === "NO_CONSENT" && reach.noConsentWithdrawn > 0 ? (
                    <span className="text-xs text-muted-foreground">{s.noConsentWithdrawn.replace("{n}", String(reach.noConsentWithdrawn))}</span>
                  ) : null}
                </span>
                <span className="font-semibold tabular-nums">{reach.excluded[r]}</span>
              </li>
            ))}
          </GroupedList>
        </div>
      )}

      {reach.segment > 0 && reach.contactables === 0 ? <Alert tone="warning">{s.emptySuggestion}</Alert> : null}
    </div>
  );
}
