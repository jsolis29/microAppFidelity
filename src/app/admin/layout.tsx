import { AppShell } from "@/components/shell/app-shell";
// Panel de administración: fuera de los buscadores.
export const metadata = { robots: { index: false, follow: false } };
import type { NavItem } from "@/components/shell/nav";
import { t } from "@/i18n";
import { requireSuperAdmin } from "@/server/web/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireSuperAdmin();
  const nav: NavItem[] = [
    { href: "/admin", label: t.nav.dashboard, icon: "home" },
    { href: "/admin/negocios", label: t.nav.businesses, icon: "businesses" },
    { href: "/admin/usuarios", label: t.nav.users, icon: "users" },
    { href: "/admin/auditoria", label: t.nav.audit, icon: "audit" },
    { href: "/admin/configuracion", label: t.nav.settings, icon: "settings" },
  ];
  return (
    <AppShell title="Plataforma" subtitle="Super admin" nav={nav} rootHref="/admin" userName={actor.name}>
      {children}
    </AppShell>
  );
}
