import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, BadgePercent, Banknote, HeartHandshake, Repeat, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { currencySymbol, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { PROMOTION_TEMPLATES, type PromotionTemplate } from "@/server/modules/promotions/domain";
import { getPromotionFormSetup } from "@/server/modules/promotions/service";
import { requireBusiness } from "@/server/web/session";
import { createPromotionAction } from "../actions";
import { PromotionForm } from "../promotion-form";

export const metadata = { title: "Nueva promoción" };

const s = t.promotions;

const ICONS: Record<PromotionTemplate, React.ReactNode> = {
  PERCENT: <BadgePercent className="size-5 shrink-0" aria-hidden />,
  FIXED: <Banknote className="size-5 shrink-0" aria-hidden />,
  FREQUENCY: <Repeat className="size-5 shrink-0" aria-hidden />,
  INACTIVE: <HeartHandshake className="size-5 shrink-0" aria-hidden />,
  CUSTOM: <Sparkles className="size-5 shrink-0" aria-hidden />,
};

function isTemplate(v: unknown): v is PromotionTemplate {
  return typeof v === "string" && (PROMOTION_TEMPLATES as readonly string[]).includes(v);
}

export default async function NewPromotionPage({ params, searchParams }: PageProps<"/panel/[slug]/promociones/nueva">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const base = `/panel/${slug}/promociones`;
  if (!can(b.actor, "promotion:manage", b.businessId)) redirect(base);
  const setup = await getPromotionFormSetup(b.actor, b.businessId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const template = isTemplate(sp.tipo) ? sp.tipo : null;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={template ? `${base}/nueva` : base} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {template ? s.changeType : s.backToList}
        </Link>
      </div>
      {template === null ? (
        <>
          <PageHeader title={s.newPromotion} description={s.chooseTypeHint} />
          <ul className="grid gap-3 sm:grid-cols-2" aria-label={s.chooseType}>
            {PROMOTION_TEMPLATES.map((tpl) => (
              <li key={tpl}>
                <Link href={`${base}/nueva?tipo=${tpl}`} className="block h-full min-h-11 rounded-lg border border-border bg-surface p-4 transition-colors hover:border-input hover:bg-muted/40">
                  <span className="type-title flex items-center gap-2 text-lg [&_svg]:text-brass">
                    {ICONS[tpl]} {s.templates[tpl].title}
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">{s.templates[tpl].example}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <PageHeader title={`${s.newPromotion}: ${s.templates[template].title}`} />
          <Card>
            <CardContent className="pt-6">
              <PromotionForm
                action={createPromotionAction.bind(null, slug)}
                template={template}
                currencySymbol={currencySymbol(setup.currency)}
                minDate={setup.today}
                values={{ startDate: setup.today }}
                submitLabel={s.saveDraft}
                successMessage={s.created}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
