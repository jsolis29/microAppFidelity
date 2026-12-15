import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Alert, PageHeader, StatCard, StatGrid } from "@/components/ui/misc";
import { formatDate, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getCampaignSend } from "@/server/modules/messaging/campaign-send";
import { sendCountText } from "@/server/modules/messaging/send-domain";
import { requireBusiness } from "@/server/web/session";
import {
  closeCampaignAction,
  markRecipientSentAction,
  openRecipientAction,
  skipRecipientAction,
  undoRecipientAction,
} from "../../../../actions";
import { RecipientList } from "./recipient-list";

export const metadata = { title: "Envío por WhatsApp" };

const s = t.send;

/**
 * Detalle de una campaña preparada (INC-11: PRO-08 a 10, F-PRO-2): métricas honestas (PRO-RN-19), avisos de la
 * promoción (PRO-RN-03), recordatorio de BAJA (§2.6) y la lista de destinatarios con sus acciones individuales.
 */
export default async function CampaignSendPage({ params }: PageProps<"/panel/[slug]/promociones/[promotionId]/campanas/[campaignId]/envio">) {
  const { slug, promotionId, campaignId } = await params;
  const b = await requireBusiness(slug);
  const data = await getCampaignSend(b.actor, b.businessId, campaignId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN" || e.code === "VALIDATION")) notFound();
    throw e;
  });
  const { campaign, promotion, metrics } = data;
  if (campaign.promotionId !== promotionId) notFound();
  const back = `/panel/${slug}/promociones/${promotion.id}`;
  // Un borrador todavía se edita en el compositor.
  if (campaign.status === "DRAFT") redirect(`${back}/campanas/${campaign.id}`);

  const banner =
    campaign.status === "CLOSED"
      ? { tone: "info" as const, text: s.banner.CLOSED }
      : promotion.effectiveStatus === "PAUSED"
        ? { tone: "warning" as const, text: s.banner.PAUSED }
        : promotion.effectiveStatus === "ENDED"
          ? { tone: "warning" as const, text: s.banner.ENDED }
          : null;
  const percent = metrics.prepared ? Math.round((metrics.markedSent / metrics.prepared) * 100) : 0;
  const progress = s.progress.replace("{n}", String(metrics.markedSent)).replace("{total}", String(metrics.prepared));
  const openedPending = metrics.openedUnconfirmed;
  const canSeeExclusions = can(b.actor, "consent:read", b.businessId);

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={back} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {t.campaigns.backToPromotion}
        </Link>
      </div>
      <PageHeader
        title={s.title}
        description={
          <>
            {promotion.name} · {t.segments.kinds[campaign.segment.segment].title}
            {campaign.preparedAt ? ` · ${s.preparedOn.replace("{fecha}", formatDate(campaign.preparedAt, { dateStyle: "medium", timeStyle: "short" }, data.timezone))}` : null}
          </>
        }
      />

      {banner ? <Alert tone={banner.tone}>{banner.text}</Alert> : null}

      <section aria-labelledby="metrics-title" className="grid gap-3">
        <h2 id="metrics-title" className="sr-only">
          {s.title}
        </h2>
        <StatGrid tone="dark" className="sm:grid-cols-4">
          <StatCard tone="dark" label={s.metrics.prepared} value={metrics.prepared} />
          <StatCard tone="dark" label={s.metrics.opened} value={metrics.opened} />
          <StatCard tone="dark" highlight label={s.metrics.markedSent} value={metrics.markedSent} />
          <StatCard tone="dark" label={s.metrics.skippedOrExcluded} value={metrics.skippedOrExcluded} />
        </StatGrid>
        <div className="grid gap-1.5">
          <p className="text-sm font-medium" aria-live="polite">
            {progress}
          </p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={metrics.prepared}
            aria-valuenow={metrics.markedSent}
            aria-valuetext={progress}
            className="h-2 overflow-hidden rounded-full bg-border"
          >
            <div className="h-full rounded-full bg-brass transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{s.metrics.honestNote}</p>
        </div>
      </section>

      {data.canSend ? (
        <Alert>
          {s.bajaReminder}{" "}
          {canSeeExclusions ? (
            <Link href={`/panel/${slug}/promociones/no-contactar`} className="font-medium underline underline-offset-2">
              {s.bajaList}
            </Link>
          ) : null}
          {canSeeExclusions ? ` ${s.bajaProfile}` : s.bajaProfileOnly}
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{s.recipientsTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {!data.canSend ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="size-4" aria-hidden /> {s.noPermission}
            </p>
          ) : data.recipients.length === 0 ? (
            <p className="text-sm text-muted-foreground">{s.recipientsEmpty}</p>
          ) : (
            <RecipientList
              recipients={data.recipients}
              timezone={data.timezone}
              canOperate={data.canOperate}
              canCorrect={data.canSend && campaign.status === "PREPARED"}
              customerBase={`/panel/${slug}/clientes`}
              openAction={openRecipientAction.bind(null, slug)}
              markAction={markRecipientSentAction.bind(null, slug)}
              skipAction={skipRecipientAction.bind(null, slug)}
              undoAction={undoRecipientAction.bind(null, slug)}
            />
          )}
        </CardContent>
      </Card>

      {data.canSend && campaign.status === "PREPARED" ? (
        <div className="border-t border-divider pt-6">
          <ConfirmAction
            action={closeCampaignAction.bind(null, slug, campaign.id)}
            title={s.closeTitle}
            description={
              openedPending > 0 ? (
                <>
                  {s.closeDescription} <strong className="text-foreground">{sendCountText("closeOpenedWarning", openedPending)}</strong>
                </>
              ) : (
                s.closeDescription
              )
            }
            confirmLabel={s.close}
            successMessage={s.closed}
            size="lg"
          >
            {s.close}
          </ConfirmAction>
        </div>
      ) : null}
    </div>
  );
}
