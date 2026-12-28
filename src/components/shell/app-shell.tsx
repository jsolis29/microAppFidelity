import Link from "next/link";
import { LogOut, UserRound } from "lucide-react";
import { logoutAction } from "@/app/(auth)/actions";
import { Logo } from "@/components/brand/logo";
import { BottomNav, SideNav, type NavItem } from "./nav";

/** Monograma redondo (carbón con letra en latón claro, 9.0:1): identidad del negocio o del panel. */
function Monogram({ name }: { name: string }) {
  const letter = name.trim().charAt(0).toUpperCase() || "·";
  return (
    <span aria-hidden className="type-display grid size-[38px] shrink-0 place-items-center rounded-full bg-primary text-[17px] text-brass-light">
      {letter}
    </span>
  );
}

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
      <aside className="hidden border-r border-border bg-surface lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="border-b border-divider px-4 py-4">
          <Logo href={rootHref} />
        </div>
        <div className="px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Monogram name={title} />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold">{title}</div>
              {subtitle ? <div className="truncate text-xs text-muted-foreground">{subtitle}</div> : null}
            </div>
          </div>
          {switcher}
        </div>
        <div className="flex-1 overflow-y-auto px-2">
          <SideNav items={nav} rootHref={rootHref} />
        </div>
        <div className="border-t border-divider p-3 text-sm">
          <Link href="/cuenta" className="flex min-h-10 items-center truncate rounded-md px-2 font-medium hover:bg-muted">{userName}</Link>
          <form action={logoutAction}>
            <button className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-muted-foreground hover:bg-muted hover:text-foreground">
              <LogOut className="size-4" /> Cerrar sesión
            </button>
          </form>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-divider bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <Monogram name={title} />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold">{title}</div>
              {subtitle ? <div className="truncate text-xs text-muted-foreground">{subtitle}</div> : null}
            </div>
          </div>
          <Link
            href="/cuenta"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <UserRound aria-hidden className="size-4" /> Cuenta
          </Link>
        </header>
        {banner}
        <main className="mx-auto max-w-[90rem] px-4 pb-28 pt-6 sm:px-6 lg:pb-10">{children}</main>
      </div>
      <BottomNav nav={nav} preferredHrefs={mobilePreferred} rootHref={rootHref} />
    </div>
  );
}
