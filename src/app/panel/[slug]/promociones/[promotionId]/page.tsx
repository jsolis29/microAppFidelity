import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { TextAreaField, TextField } from "@/components/ui/form-fields";
import { Alert, PageHeader } from "@/components/ui/misc";
import { currencySymbol, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { centsToPriceInput } from "@/server/modules/barbershop/domain";
import { getPromotion } from "@/server/modules/promotions/service";
import { requireBusiness } from "@/server/web/session";
import { changePromotionStatusAction, duplicatePromotionAction, updatePromotionAction } from "../actions";
import { PromotionForm } from "../promotion-form";
import { formatDay, periodLabel, PromotionStatusBadge } from "../promotion-ui";

export const metadata = { title: "Promoción" };

const s = t.promotions;

/** Segmento sugerido por el tipo de promoción (PO §2.1): Frecuencia → Frecuentes, Te extrañamos → Inactivos. */
const SUGGESTED_SEGMENT: Partial<Record<string, string>> = { FREQUENCY: "FREQUENT", INACTIVE: "INACTIVE" };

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

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={base} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {s.backToList}
        </Link>
      </div>
      <PageHeader title={p.name} description={s.templates[p.template].title} actions={<PromotionStatusBadge status={p.effectiveStatus} />} />

      {p.effectiveStatus === "SCHEDULED" ? <Alert>{s.scheduledHint.replace("{fecha}", formatDay(p.startDate))}</Alert> : null}
      {p.effectiveStatus === "ENDED" ? <Alert>{s.endedHint}</Alert> : null}

      <Card>
        <CardContent className="grid gap-3 pt-6 text-sm">
          <div>
            <p className="text-muted-foreground">{s.fields.benefitType}</p>
            <p className="font-medium">{p.benefitLabel}</p>
          </div>
          <div>
            <p className="text-muted-foreground">{s.period}</p>
            <p>{periodLabel(p.startDate, p.endDate)}</p>
          </div>
          {p.description ? <p className="whitespace-pre-line">{p.description}</p> : null}
          {p.terms ? <p className="whitespace-pre-line text-muted-foreground">{p.terms}</p> : null}
          {canManage ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {p.transitions.map((to) => {
                const key = to === "ACTIVE" && p.status === "PAUSED" ? "RESUME" : to;
                return (
                  <ConfirmAction
                    key={to}
                    action={changePromotionStatusAction.bind(null, slug, p.id, to)}
                    title={`${s.actions[key]}: ${p.name}`}
                    description={s.confirm[key]}
                    confirmLabel={s.actions[key]}
                    successMessage={s.done[key]}
                    variant={to === "ACTIVE" ? "default" : "outline"}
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
              >
                {s.actions.duplicate}
              </ConfirmAction>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div>
        <Button asChild variant="outline" size="lg" className="w-full sm:w-auto">
          <Link href={`${base}/segmentos?segment=${SUGGESTED_SEGMENT[p.template] ?? "ALL"}&from=${p.id}`}>
            <Users className="size-4" aria-hidden /> {t.segments.link}
          </Link>
        </Button>
      </div>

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
                <ActionForm action={updatePromotionAction.bind(null, slug, p.id)} successMessage={s.saved} className="sm:grid-cols-2">
                  <TextField
                    label={s.fields.endDate}
                    name="endDate"
                    type="date"
                    min={p.endDate ?? data.today}
                    defaultValue={p.endDate ?? ""}
                    hint={s.fields.endDateLiveHint}
                  />
                  <TextAreaField className="sm:col-span-2" label={s.fields.description} name="description" defaultValue={p.description ?? ""} maxLength={500} />
                  <TextAreaField className="sm:col-span-2" label={s.fields.terms} name="terms" defaultValue={p.terms ?? ""} maxLength={1000} />
                  <div className="sm:col-span-2">
                    <SubmitButton>{s.save}</SubmitButton>
                  </div>
                </ActionForm>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
