import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MessageCircle, Plus, Send, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Alert, PageHeader, GroupedList } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { currencySymbol, formatDate, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { centsToPriceInput } from "@/server/modules/barbershop/domain";
import { listPromotionCampaigns } from "@/server/modules/messaging/campaigns";
import { getPromotion } from "@/server/modules/promotions/service";
import { requireBusiness } from "@/server/web/session";
import { changePromotionStatusAction, deleteCampaignAction, duplicatePromotionAction, updatePromotionAction } from "../actions";
import { PromotionForm } from "../promotion-form";
import { LiveEditForm } from "./live-edit-form";
import { formatDay, periodLabel, PromotionStatusBadge } from "../promotion-ui";
import { segmentHint, suggestedSegment } from "../segmentos/segment-labels";
import { DeleteCampaignButton } from "./campanas/delete-campaign-button";

export const metadata = { title: "Promoción" };

const s = t.promotions;

const c = t.campaigns;

export default async function PromotionPage({ params }: PageProps<"/panel/[slug]/promociones/[promotionId]">) {
  const { slug, promotionId } = await params;
  const b = await requireBusiness(slug);
  const data = await getPromotion(b.actor, b.businessId, promotionId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN" || e.code === "VALIDATION")) notFound();
    throw e;
  });
  const p = data.promotion;
  const canManage = can(b.actor, "promotion:manage", b.businessId);
  const base = `/panel/${slug}/promociones`;
  const campaigns = await listPromotionCampaigns(b.actor, b.businessId, p.id);
  const canCompose = canManage && p.effectiveStatus === "ACTIVE";
  const notActiveKey = p.effectiveStatus === "ACTIVE" ? null : p.effectiveStatus;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={base} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {s.backToList}
        </Link>
      </div>
      <PageHeader title={p.name} description={s.templates[p.template].title} actions={<PromotionStatusBadge status={p.effectiveStatus} />} />

      {p.effectiveStatus === "SCHEDULED" ? <Alert>{s.scheduledHint.replace("{fecha}", formatDay(p.startDate))}</Alert> : null}
      {p.effectiveStatus === "ENDED" ? <Alert>{s.endedHint}</Alert> : null}
      {/* N-1: un borrador con el fin vencido no ofrece "Activar"; se explica por qué. */}
      {p.effectiveStatus === "DRAFT" && p.endPassed ? <Alert tone="warning">{s.errors.activateEndInPast}</Alert> : null}

      <Card>
        <CardContent className="grid gap-3 pt-6 text-sm">
          <div>
            <p className="type-eyebrow">{s.fields.benefitType}</p>
            <p className="type-title mt-1 text-xl">{p.benefitLabel}</p>
          </div>
          <div>
            <p className="type-eyebrow">{s.period}</p>
            <p className="mt-1">{periodLabel(p.startDate, p.endDate)}</p>
          </div>
          {p.description ? <p className="whitespace-pre-line">{p.description}</p> : null}
          {p.terms ? <p className="whitespace-pre-line text-muted-foreground">{p.terms}</p> : null}
          {canManage ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {p.transitions.map((to) => {
                const key = to === "ACTIVE" && p.status === "PAUSED" ? "RESUME" : to;
                // N-2: una programada todavía no estaba vigente.
                const description = to === "PAUSED" && p.effectiveStatus === "SCHEDULED" ? s.confirm.PAUSED_SCHEDULED : s.confirm[key];
                return (
                  <ConfirmAction
                    key={to}
                    action={changePromotionStatusAction.bind(null, slug, p.id, to)}
                    title={`${s.actions[key]}: ${p.name}`}
                    description={description}
                    confirmLabel={s.actions[key]}
                    successMessage={s.done[key]}
                    variant={to === "ACTIVE" ? "default" : "outline"}
                    size="lg"
                    danger={to === "ENDED"}
                  >
                    {s.actions[key]}
                  </ConfirmAction>
                );
              })}
              <ConfirmAction
                action={duplicatePromotionAction.bind(null, slug, p.id)}
                title={`${s.actions.duplicate}: ${p.name}`}
                description={s.confirm.duplicate}
                confirmLabel={s.actions.duplicate}
                successMessage={s.done.duplicate}
                variant={p.effectiveStatus === "ENDED" ? "default" : "outline"}
                size="lg"
              >
                {s.actions.duplicate}
              </ConfirmAction>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div>
        <Button asChild variant="outline" size="lg" className="w-full sm:w-auto">
          <Link href={`${base}/segmentos?segment=${suggestedSegment(p.template)}&from=${p.id}`}>
            <Users className="size-4" aria-hidden /> {t.segments.link}
          </Link>
        </Button>
      </div>

      {/* INC-10: borradores de campañas por WhatsApp de esta promoción. */}
      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid gap-1">
            <CardTitle className="flex items-center gap-2">
              <MessageCircle className="size-5 text-brass" aria-hidden /> {c.title}
            </CardTitle>
            <p className="text-sm text-muted-foreground">{c.sectionHint}</p>
          </div>
          {canCompose ? (
            <Button asChild size="lg" className="w-full sm:w-auto">
              <Link href={`${base}/${p.id}/campanas/nueva`}>
                <Plus aria-hidden /> {c.newCampaign}
              </Link>
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4">
          {canManage && notActiveKey ? <Alert>{c.notActive[notActiveKey].replace("{fecha}", formatDay(p.startDate))}</Alert> : null}
          {campaigns.length === 0 ? (
            <div className="grid gap-1 text-sm">
              <p className="font-medium">{c.empty}</p>
              {canCompose ? <p className="text-muted-foreground">{c.emptyHint}</p> : null}
            </div>
          ) : (
            <GroupedList>
              {campaigns.map((cp) => (
                <li key={cp.id} className="grid gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={cp.status === "PREPARED" ? "info" : "neutral"}>{c.status[cp.status]}</Badge>
                    <span className="text-sm font-medium">{t.segments.kinds[cp.segment.segment].title}</span>
                    <span className="text-xs text-muted-foreground">
                      {c.updatedOn.replace("{fecha}", formatDate(cp.updatedAt, { dateStyle: "medium" }, data.timezone))}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{segmentHint(cp.segment.segment, cp.segment as { days?: number; minDays?: number; maxMissing?: number })}</p>
                  <p className="line-clamp-2 whitespace-pre-line break-words text-sm">{cp.messageTemplate}</p>
                  {cp.problem ? <Alert tone="warning">{c.needsChanges.replace("{error}", cp.problem)}</Alert> : null}
                  {canManage && cp.status === "DRAFT" ? (
                    <div className="flex flex-wrap gap-2">
                      {canCompose ? (
                        <Button asChild variant="outline" size="lg">
                          <Link href={`${base}/${p.id}/campanas/${cp.id}`}>{c.edit}</Link>
                        </Button>
                      ) : null}
                      <DeleteCampaignButton action={deleteCampaignAction.bind(null, slug, cp.id)} />
                    </div>
                  ) : null}
                  {cp.status !== "DRAFT" ? (
                    /* INC-11: una campaña preparada o cerrada se ve en su detalle (métricas y destinatarios). */
                    <div>
                      <Button asChild variant="outline" size="lg" className="w-full sm:w-auto">
                        <Link href={`${base}/${p.id}/campanas/${cp.id}/envio`}>
                          <Send aria-hidden /> {t.send.openDetail}
                        </Link>
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </GroupedList>
          )}
        </CardContent>
      </Card>

      {canManage && p.editMode !== "NONE" ? (
        <Card>
          <CardHeader>
            <CardTitle>{s.edit}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            {p.editMode === "ALL" ? (
              <PromotionForm
                action={updatePromotionAction.bind(null, slug, p.id)}
                template={p.template}
                currencySymbol={currencySymbol(data.currency)}
                minDate={data.today}
                values={{
                  name: p.name,
                  description: p.description,
                  benefitType: p.benefitType,
                  percent: p.benefitType === "PERCENT" && p.benefitValue !== null ? String(p.benefitValue) : "",
                  amount: p.benefitType === "FIXED_AMOUNT" && p.benefitValue !== null ? centsToPriceInput(p.benefitValue) : "",
                  benefitText: p.benefitText,
                  terms: p.terms,
                  startDate: p.startDate,
                  endDate: p.endDate,
                }}
                submitLabel={s.save}
                successMessage={s.saved}
              />
            ) : (
              <>
                <Alert>{s.liveEditHint}</Alert>
                <LiveEditForm action={updatePromotionAction.bind(null, slug, p.id)} endDate={p.endDate} description={p.description} terms={p.terms} />
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
