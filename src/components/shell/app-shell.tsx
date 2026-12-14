import Link from "next/link";
import { LogOut } from "lucide-react";
import { logoutAction } from "@/app/(auth)/actions";
import { Logo } from "@/components/brand/logo";
import { BottomNav, SideNav, type NavItem } from "./nav";

export function AppShell({
  title,
  subtitle,
  nav,
  mobilePreferred,
  rootHref,
  userName,
  switcher,
  banner,
  children,
}: {
  title: string;
  subtitle?: string;
  nav: NavItem[];
  /** hrefs que van primero en la barra inferior del celular (el resto queda en "Más"). */
  mobilePreferred?: string[];
  rootHref: string;
  userName: string;
  switcher?: React.ReactNode;
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="hidden border-r bg-surface lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="border-b px-4 py-4">
          <Logo href={rootHref} />
        </div>
        <div className="px-4 py-3">
          <div className="type-title truncate text-base">{title}</div>
          {subtitle ? <div className="truncate text-xs text-muted-foreground">{subtitle}</div> : null}
          {switcher}
        </div>
        <div className="flex-1 overflow-y-auto px-2">
          <SideNav items={nav} rootHref={rootHref} />
        </div>
        <div className="border-t p-3 text-sm">
          <Link href="/cuenta" className="block truncate rounded-md px-2 py-1.5 hover:bg-muted">{userName}</Link>
          <form action={logoutAction}>
            <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted">
              <LogOut className="size-4" /> Cerrar sesión
            </button>
          </form>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-surface/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="min-w-0">
            <div className="type-title truncate text-base">{title}</div>
            {subtitle ? <div className="truncate text-xs text-muted-foreground">{subtitle}</div> : null}
          </div>
          <Link href="/cuenta" className="text-xs text-muted-foreground">Cuenta</Link>
        </header>
        {banner}
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:pb-10">{children}</main>
      </div>
      <BottomNav nav={nav} preferredHrefs={mobilePreferred} rootHref={rootHref} />
    </div>
  );
}
