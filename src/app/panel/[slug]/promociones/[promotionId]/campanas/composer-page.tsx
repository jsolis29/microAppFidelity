import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can, type StaffActor } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getCampaignComposer, previewCampaign } from "@/server/modules/messaging/campaigns";
import { createCampaignAction, deleteCampaignAction, prepareCampaignAction, previewCampaignAction, updateCampaignAction } from "../../actions";
import { formatDay } from "../../promotion-ui";
import { segmentHint, suggestedSegment, type SegmentKindKey } from "../../segmentos/segment-labels";
import { CampaignComposer } from "./composer";
import { DeleteCampaignButton } from "./delete-campaign-button";

const s = t.campaigns;

type SegmentParams = { days?: number; minDays?: number; maxMissing?: number };

function notFoundOn(e: unknown): never {
  if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN" || e.code === "VALIDATION")) notFound();
  throw e;
}

/** Pantalla del compositor (nueva campaña o edición de un borrador). */
export async function ComposerPage({
  slug,
  actor,
  businessId,
  promotionId,
  campaignId,
}: {
  slug: string;
  actor: StaffActor;
  businessId: string;
  promotionId: string;
  campaignId: string | null;
}) {
  const data = await getCampaignComposer(actor, businessId, promotionId, campaignId).catch(notFoundOn);
  const { promotion, campaign, context } = data;
  const back = `/panel/${slug}/promociones/${promotion.id}`;
  // INC-10 N-5: una campaña preparada o cerrada ya no se edita: se ve en su detalle.
  if (campaign && campaign.status !== "DRAFT") redirect(`${back}/campanas/${campaign.id}/envio`);
  const canSend = can(actor, "campaign:send", businessId);

  const segment = (campaign?.segment.segment ?? suggestedSegment(promotion.template)) as SegmentKindKey;
  const params = campaign?.segment ?? { segment };
  const values = Object.fromEntries(
    (["days", "minDays", "maxMissing"] as const).filter((k) => k in params).map((k) => [k, String((params as Record<string, unknown>)[k])]),
  );
  const template = campaign?.messageTemplate ?? s.defaultMessage;

  const header = (
    <>
      <div>
        <Link href={back} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {s.backToPromotion}
        </Link>
      </div>
      <PageHeader title={campaign ? s.editCampaign : s.newCampaign} description={`${promotion.name} · ${s.composerDescription}`} />
    </>
  );

  if (!data.canCompose) {
    const status = promotion.effectiveStatus === "ACTIVE" ? "DRAFT" : promotion.effectiveStatus;
    return (
      <div className="grid max-w-3xl gap-6">
        {header}
        <Alert tone="warning">{s.notActive[status].replace("{fecha}", formatDay(promotion.startDate))}</Alert>
        {campaign ? (
          /* N-3: el borrador en solo lectura (segmento y mensaje completo) para decidir antes de eliminarlo. */
          <Card>
            <CardHeader>
              <CardTitle>{s.readOnlyTitle}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm">
              <div className="grid gap-1">
                <p className="type-eyebrow">{t.segments.segmentLabel}</p>
                <p className="font-medium">{t.segments.kinds[campaign.segment.segment].title}</p>
                <p className="text-xs text-muted-foreground">{segmentHint(campaign.segment.segment, campaign.segment as SegmentParams)}</p>
              </div>
              <div className="grid gap-1">
                <p className="type-eyebrow">{s.messageLabel}</p>
                <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted p-3">{campaign.messageTemplate}</p>
              </div>
              {campaign.problem ? <Alert tone="warning">{s.needsChanges.replace("{error}", campaign.problem)}</Alert> : null}
            </CardContent>
          </Card>
        ) : null}
        {campaign && campaign.status === "DRAFT" ? (
          <div>
            <DeleteCampaignButton action={deleteCampaignAction.bind(null, slug, campaign.id)} />
          </div>
        ) : null}
      </div>
    );
  }

  const preview = await previewCampaign(actor, businessId, promotion.id, { ...params, messageTemplate: template }).catch(notFoundOn);

  return (
    <div className="grid max-w-5xl gap-6">
      {header}
      {campaign?.problem ? <Alert tone="warning">{s.needsChanges.replace("{error}", campaign.problem)}</Alert> : null}
      <CampaignComposer
        action={campaign ? updateCampaignAction.bind(null, slug, campaign.id) : createCampaignAction.bind(null, slug, promotion.id)}
        previewAction={previewCampaignAction.bind(null, slug, promotion.id)}
        initialSegment={segment}
        initialValues={values}
        initialTemplate={template}
        initialAudience={{ reach: preview.audience, sampleFirstName: preview.sample?.firstName ?? null }}
        context={context}
        successMessage={campaign ? s.saved : s.created}
        createdBase={campaign ? undefined : `${back}/campanas`}
        validateOnLoad={!!campaign?.problem}
        prepare={
          canSend
            ? campaign
              ? {
                  action: prepareCampaignAction.bind(null, slug, promotion.id, campaign.id),
                  detailHref: `${back}/campanas/${campaign.id}/envio`,
                  blockedReason: campaign.problem,
                }
              : { action: null, detailHref: null, blockedReason: null }
            : null
        }
      />
      {campaign ? (
        <div className="border-t border-divider pt-6">
          <DeleteCampaignButton action={deleteCampaignAction.bind(null, slug, campaign.id)} />
        </div>
      ) : null}
    </div>
  );
}
