import Link from "next/link";
import { AppShell } from "@/components/shell/app-shell";
import type { NavItem } from "@/components/shell/nav";
import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { isBarbershopEnabledFor } from "@/server/modules/barbershop/service";
import { requireBusiness } from "@/server/web/session";

export default async function BusinessLayout({ children, params }: LayoutProps<"/panel/[slug]">) {
  const { slug } = await params;
  const ctx = await requireBusiness(slug);
  const base = `/panel/${slug}`;
  const allowed = (p: Parameters<typeof can>[1]) => can(ctx.actor, p, ctx.businessId);
  const barbershop = await isBarbershopEnabledFor(ctx.actor, ctx.businessId);

  const nav: NavItem[] = [
    { href: base, label: t.nav.dashboard, icon: "home" },
    ...(allowed("stamp:create") ? [{ href: `${base}/escanear`, label: t.nav.scan, icon: "scan" as const, primary: true }] : []),
    { href: `${base}/clientes`, label: t.nav.customers, icon: "customers" },
    { href: `${base}/tarjetas`, label: t.nav.cards, icon: "cards" },
    { href: `${base}/programas`, label: t.nav.programs, icon: "programs" },
    ...(barbershop ? [{ href: `${base}/barberia`, label: t.nav.barbershop, icon: "barbershop" as const }] : []),
    ...(allowed("report:read") ? [{ href: `${base}/reportes`, label: t.nav.reports, icon: "reports" as const }] : []),
    ...(allowed("staff:manage") ? [{ href: `${base}/equipo`, label: t.nav.staff, icon: "staff" as const }] : []),
    { href: `${base}/qr`, label: t.nav.registrationQr, icon: "qr" },
    ...(allowed("audit:read") ? [{ href: `${base}/actividad`, label: t.nav.activity, icon: "activity" as const }] : []),
    ...(allowed("business:update") ? [{ href: `${base}/configuracion`, label: t.nav.settings, icon: "settings" as const }] : []),
  ];
  const mobile = nav.filter((n) => [base, `${base}/escanear`, `${base}/clientes`, `${base}/programas`, `${base}/reportes`, `${base}/qr`].includes(n.href));
  // El botón de escanear va al centro de la barra inferior.
  const scanIdx = mobile.findIndex((n) => n.primary);
  if (scanIdx > 0 && mobile.length >= 3) mobile.splice(2, 0, mobile.splice(scanIdx, 1)[0]!);

  const others = ctx.actor.memberships.filter((m) => m.businessSlug !== slug);
  return (
    <AppShell
      title={ctx.businessName}
      subtitle={t.enums.role[ctx.role]}
      nav={nav}
      mobileNav={mobile}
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
        ) : null
      }
    >
      {children}
    </AppShell>
  );
}
