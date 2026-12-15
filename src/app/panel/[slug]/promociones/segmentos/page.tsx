import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { AppError } from "@/server/lib/errors";
import { previewSegment } from "@/server/modules/messaging/segments";
import { requireBusiness } from "@/server/web/session";
import { ReachSummary } from "./reach-summary";
import { SegmentPicker } from "./segment-picker";
import { segmentHint, type SegmentKindKey } from "./segment-labels";

export const metadata = { title: "Segmentos" };

const s = t.segments;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Segmentos y alcance (INC-09: PRO-04, PRO-05). Conteo en vivo del segmento y de los contactables con su desglose. */
export default async function SegmentsPage({ params, searchParams }: PageProps<"/panel/[slug]/promociones/segmentos">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const kinds = Object.keys(s.kinds) as SegmentKindKey[];
  const requested = one(sp.segment);
  const segment: SegmentKindKey = kinds.includes(requested as SegmentKindKey) ? (requested as SegmentKindKey) : "ALL";
  const values = { days: one(sp.days), minDays: one(sp.minDays), maxMissing: one(sp.maxMissing) };
  const from = one(sp.from);
  const promotionId = from && UUID.test(from) ? from : undefined;
  const base = `/panel/${slug}/promociones`;

  let result: Awaited<ReturnType<typeof previewSegment>> | null = null;
  let fieldErrors: Record<string, string[]> = {};
  try {
    result = await previewSegment(b.actor, b.businessId, { segment, ...values });
  } catch (e) {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    if (e instanceof AppError && e.code === "VALIDATION") fieldErrors = e.fieldErrors ?? {};
    else throw e;
  }

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link
          href={promotionId ? `${base}/${promotionId}` : base}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden /> {promotionId ? t.common.back : t.promotions.backToList}
        </Link>
      </div>
      <PageHeader title={s.title} description={s.description} />

      <Card>
        <CardContent className="pt-6">
          <SegmentPicker segment={segment} values={values} errors={fieldErrors} from={promotionId} />
        </CardContent>
      </Card>

      {result ? (
        <section aria-live="polite" aria-labelledby="segment-result" className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle id="segment-result" className="flex items-center gap-2 text-lg">
                <Users className="size-5 shrink-0 text-brass" aria-hidden />
                {s.count.replace("{segmento}", String(result.segment)).replace("{contactables}", String(result.contactables))}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {s.kinds[segment].title}: {segmentHint(segment, result.params as { days?: number; minDays?: number; maxMissing?: number })}
              </p>
            </CardHeader>
            <CardContent className="grid gap-4">
              <ReachSummary reach={result} />
              <p className="text-xs text-muted-foreground">
                {s.liveHint} {s.frequencyNote}
              </p>
            </CardContent>
          </Card>
          <div>
            <Link href={`${base}/no-contactar`} className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline">
              {t.exclusions.link}
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
