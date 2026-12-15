import { PaymentInstructions, SubscriptionBadge } from "@/components/business/subscription";
import { GroupedList, PageHeader } from "@/components/ui/misc";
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
      <GroupedList className="text-sm">
        <li className="flex min-h-12 items-center justify-between gap-2 px-4 py-3">
          <span className="text-muted-foreground">{s.state}</span>
          <SubscriptionBadge status={state.status} />
        </li>
        <li className="flex min-h-12 items-center justify-between gap-2 px-4 py-3">
          <span className="text-muted-foreground">{s.endsOn}</span>
          <span className="font-medium">{state.endsAt ? formatDateTime(state.endsAt) : s.never}</span>
        </li>
        <li className="flex min-h-12 items-center justify-between gap-2 px-4 py-3">
          <span className="text-muted-foreground">{s.daysLeft}</span>
          <span className="type-title text-xl">{state.daysLeft}</span>
        </li>
      </GroupedList>
      <PaymentInstructions text={subscription.paymentInstructions} supportEmail={general.supportEmail} />
    </div>
  );
}
