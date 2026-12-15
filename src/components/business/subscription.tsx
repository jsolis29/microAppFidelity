import Link from "next/link";
import { logoutAction } from "@/app/(auth)/actions";
import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Alert, GroupedList } from "@/components/ui/misc";
import { t } from "@/i18n";
import type { SubscriptionStatus } from "@/server/modules/businesses/subscription";

const TONE = { TRIAL: "info", ACTIVE: "success", EXPIRED: "danger" } as const;

export function SubscriptionBadge({ status }: { status: SubscriptionStatus }) {
  return <Badge tone={TONE[status]}>{t.subscription.statusLabel[status]}</Badge>;
}

/** Instrucciones de pago del super admin. Texto plano: React lo escapa; solo se respetan los saltos de línea. */
export function PaymentInstructions({ text, supportEmail }: { text: string; supportEmail: string }) {
  const s = t.subscription;
  return (
    <div className="grid gap-2">
      <h2 className="type-eyebrow">{s.howToPay}</h2>
      <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-4 text-sm">{text || s.noInstructions}</p>
      {supportEmail ? <p className="text-xs text-muted-foreground">{s.contactSupport.replace("{email}", supportEmail)}</p> : null}
    </div>
  );
}

/**
 * Pantalla completa que reemplaza el panel cuando la prueba o la suscripción vencieron.
 * Solo recibe datos serializables.
 */
export function SubscriptionBlockedScreen({
  businessName,
  everPaid,
  instructions,
  supportEmail,
  otherBusinesses,
}: {
  businessName: string;
  everPaid: boolean;
  instructions: string;
  supportEmail: string;
  otherBusinesses: { slug: string; name: string }[];
}) {
  const s = t.subscription;
  return (
    <div className="mx-auto grid min-h-dvh max-w-md content-start gap-6 px-4 py-10">
      <Logo />
      <div className="grid gap-2">
        <p className="type-eyebrow">{businessName}</p>
        <h1 className="type-display text-[2.125rem]">{everPaid ? s.expiredTitle : s.trialEndedTitle}</h1>
        <p className="text-sm text-muted-foreground">{s.blockedBody.replace("{name}", businessName)}</p>
      </div>
      <PaymentInstructions text={instructions} supportEmail={supportEmail} />
      <Alert tone="info">{s.afterPayment}</Alert>
      {otherBusinesses.length ? (
        <div className="grid gap-2">
          <h2 className="type-eyebrow">{s.otherBusinesses}</h2>
          <GroupedList>
            {otherBusinesses.map((b) => (
              <li key={b.slug}>
                <Link href={`/panel/${b.slug}`} className="flex min-h-12 items-center px-4 py-2 text-sm font-medium hover:bg-muted">{b.name}</Link>
              </li>
            ))}
          </GroupedList>
        </div>
      ) : null}
      <form action={logoutAction}>
        <button type="submit" className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">{t.nav.logout}</button>
      </form>
    </div>
  );
}
