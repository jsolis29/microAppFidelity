import { PaymentInstructions, SubscriptionBadge } from "@/components/business/subscription";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { formatDateTime, t } from "@/i18n";
import { subscriptionState } from "@/server/modules/businesses/subscription";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { requireBusiness } from "@/server/web/session";

export const metadata = { title: "Suscripción" };

/** Estado de la suscripción e instrucciones de pago. Si venció, el layout muestra la pantalla de pago. */
export default async function SubscriptionPage({ params }: PageProps<"/panel/[slug]/suscripcion">) {
  const { slug } = await params;
  const b = await requireBusiness(slug, { allowExpired: true });
  const s = t.subscription;
  const state = subscriptionState(b);
  const { subscription, general } = await getPlatformSettings();
  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader title={s.pageTitle} description={s.pageDescription} />
      <Card>
        <CardContent className="grid gap-3 pt-6 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{s.state}</span>
            <SubscriptionBadge status={state.status} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{s.endsOn}</span>
            <span>{state.endsAt ? formatDateTime(state.endsAt) : s.never}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{s.daysLeft}</span>
            <span>{state.daysLeft}</span>
          </div>
        </CardContent>
      </Card>
      <PaymentInstructions text={subscription.paymentInstructions} supportEmail={general.supportEmail} />
    </div>
  );
}
