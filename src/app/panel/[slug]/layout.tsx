import Link from "next/link";
import { AppShell } from "@/components/shell/app-shell";
// Panel del negocio: fuera de los buscadores.
export const metadata = { robots: { index: false, follow: false } };
import type { NavItem } from "@/components/shell/nav";
import { businessMobileHrefs } from "@/components/shell/nav-items";
import { SubscriptionBlockedScreen } from "@/components/business/subscription";
import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { isBarbershopEnabledFor } from "@/server/modules/barbershop/service";
import { isWebsiteEnabledFor } from "@/server/modules/website/service";
import { shouldWarnTrial, subscriptionState } from "@/server/modules/businesses/subscription";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { requireBusiness } from "@/server/web/session";

export default async function BusinessLayout({ children, params }: LayoutProps<"/panel/[slug]">) {
  const { slug } = await params;
  const ctx = await requireBusiness(slug, { allowExpired: true });
  const base = `/panel/${slug}`;
  const others = ctx.actor.memberships.filter((m) => m.businessSlug !== slug);

  // Prueba o suscripción vencida: el personal solo ve la pantalla de pago (el SUPER_ADMIN nunca se bloquea).
  if (ctx.subscriptionBlocked) {
    const { subscription, general } = await getPlatformSettings();
    return (
      <SubscriptionBlockedScreen
        businessName={ctx.businessName}
        everPaid={ctx.paidUntil !== null}
        instructions={subscription.paymentInstructions}
        supportEmail={general.supportEmail}
        otherBusinesses={others.map((m) => ({ slug: m.businessSlug, name: m.businessName }))}
      />
    );
  }
  const sub = subscriptionState(ctx);
  const trialWarning = (ctx.role === "OWNER" || ctx.role === "MANAGER") && ctx.status === "ACTIVE" && shouldWarnTrial(sub);

  const allowed = (p: Parameters<typeof can>[1]) => can(ctx.actor, p, ctx.businessId);
  const [barbershop, website] = await Promise.all([
    isBarbershopEnabledFor(ctx.actor, ctx.businessId),
    isWebsiteEnabledFor(ctx.actor, ctx.businessId),
  ]);

  // Secciones agrupadas por afinidad (la barra lateral muestra un encabezado por grupo; la barra inferior las aplana).
  const g = t.nav.groups;
  const nav: NavItem[] = [
    { href: base, label: t.nav.dashboard, icon: "home" },
    // Fidelización: operar en caja y administrar el programa de sellos.
    ...(allowed("stamp:create") ? [{ href: `${base}/escanear`, label: t.nav.scan, icon: "scan" as const, primary: true, group: g.loyalty }] : []),
    { href: `${base}/programas`, label: t.nav.programs, icon: "programs", group: g.loyalty },
    { href: `${base}/tarjetas`, label: t.nav.cards, icon: "cards", group: g.loyalty },
    { href: `${base}/qr`, label: t.nav.registrationQr, icon: "qr", group: g.loyalty },
    // Clientes: la base de clientes y las promociones que se les envían.
    { href: `${base}/clientes`, label: t.nav.customers, icon: "customers", group: g.customers },
    ...(allowed("promotion:read") ? [{ href: `${base}/promociones`, label: t.nav.promotions, icon: "promotions" as const, group: g.customers }] : []),
    // Citas (solo con el módulo activo).
    ...(barbershop
      ? [
          { href: `${base}/agenda`, label: t.nav.agenda, icon: "agenda" as const, group: g.appointments },
          { href: `${base}/barberia`, label: t.nav.barbershop, icon: "barbershop" as const, group: g.appointments },
        ]
      : []),
    // Negocio: análisis, equipo y configuración.
    ...(allowed("report:read") ? [{ href: `${base}/reportes`, label: t.nav.reports, icon: "reports" as const, group: g.business }] : []),
    ...(allowed("staff:manage") ? [{ href: `${base}/equipo`, label: t.nav.staff, icon: "staff" as const, group: g.business }] : []),
    ...(website ? [{ href: `${base}/sitio-web`, label: t.nav.website, icon: "website" as const, group: g.business }] : []),
    ...(allowed("audit:read") ? [{ href: `${base}/actividad`, label: t.nav.activity, icon: "activity" as const, group: g.business }] : []),
    ...(allowed("business:update") ? [{ href: `${base}/configuracion`, label: t.nav.settings, icon: "settings" as const, group: g.business }] : []),
  ];
  return (
    <AppShell
      title={ctx.businessName}
      subtitle={t.enums.role[ctx.role]}
      nav={nav}
      mobilePreferred={businessMobileHrefs(base, barbershop)}
      rootHref={base}
      userName={ctx.actor.name}
      switcher={
        others.length || ctx.actor.platformRole === "SUPER_ADMIN" ? (
          <div className="mt-2 flex flex-wrap gap-x-3 text-xs">
            {others.map((m) => (
              <Link key={m.businessId} href={`/panel/${m.businessSlug}`} className="text-muted-foreground hover:underline">
                {m.businessName}
              </Link>
            ))}
            {ctx.actor.platformRole === "SUPER_ADMIN" ? <Link href="/admin" className="text-muted-foreground hover:underline">Super admin</Link> : null}
          </div>
        ) : null
      }
      banner={
        ctx.status !== "ACTIVE" ? (
          <div className="px-4 pt-4 sm:px-6">
            <Alert tone="warning">Este negocio está {t.enums.businessStatus[ctx.status].toLowerCase()}. Las operaciones están deshabilitadas.</Alert>
          </div>
        ) : trialWarning ? (
          <div className="px-4 pt-4 sm:px-6">
            <Alert tone="warning">
              {sub.daysLeft === 1 ? t.subscription.trialBannerOne : t.subscription.trialBanner.replace("{n}", String(sub.daysLeft))}{" "}
              <Link href={`${base}/suscripcion`} className="font-medium underline">{t.subscription.trialBannerLink}</Link>
            </Alert>
          </div>
        ) : null
      }
    >
      {children}
    </AppShell>
  );
}
