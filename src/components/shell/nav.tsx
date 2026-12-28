"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import * as Icons from "lucide-react";
import * as React from "react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { mobileNavItems } from "./nav-items";

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  primary?: boolean;
  /** Encabezado del grupo al que pertenece (en la barra lateral). Los ítems del mismo grupo van contiguos. */
  group?: string;
}

const ICONS = {
  home: Icons.LayoutDashboard,
  scan: Icons.ScanLine,
  programs: Icons.Stamp,
  customers: Icons.Users,
  cards: Icons.CreditCard,
  staff: Icons.UserCog,
  reports: Icons.ChartColumn,
  settings: Icons.Settings,
  qr: Icons.QrCode,
  activity: Icons.History,
  businesses: Icons.Store,
  users: Icons.UsersRound,
  audit: Icons.ShieldCheck,
  barbershop: Icons.ListChecks,
  agenda: Icons.CalendarDays,
  promotions: Icons.BadgePercent,
  website: Icons.Globe,
};

function isActive(pathname: string, href: string, exact: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

export function SideNav({ items, rootHref, onNavigate }: { items: NavItem[]; rootHref: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Principal" className="grid gap-0.5">
      {items.map((it, i) => {
        const Icon = ICONS[it.icon];
        const active = isActive(pathname, it.href, it.href === rootHref);
        // Encabezado del grupo al empezar uno nuevo (separa los bloques de secciones afines).
        const header = it.group && it.group !== items[i - 1]?.group ? it.group : null;
        return (
          <React.Fragment key={it.href}>
            {header ? (
              <h2 className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:pt-1">{header}</h2>
            ) : null}
            <Link
              href={it.href}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                // Activo: carbón con latón claro (9.0:1), como la barra inferior.
                active && "bg-primary font-semibold text-brass-light hover:bg-primary hover:text-brass-light",
              )}
            >
              <Icon className="size-4" />
              {it.label}
            </Link>
          </React.Fragment>
        );
      })}
    </nav>
  );
}

/**
 * Barra inferior en móvil: 5 casillas con "Escanear" destacado al centro; si el menú no cabe, la 5.ª es "Más".
 * Carbón con el activo en latón claro (9.0:1) y el resto en gris claro (9.3:1); foco en latón claro.
 */
export function BottomNav({ nav, preferredHrefs, rootHref }: { nav: NavItem[]; preferredHrefs?: string[]; rootHref: string }) {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const { items, more } = mobileNavItems(nav, preferredHrefs);
  const overflowActive = more && !items.some((it) => isActive(pathname, it.href, it.href === rootHref));
  const cell =
    "flex min-h-[52px] w-full flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-medium text-charcoal-muted transition-colors hover:text-primary-foreground focus-visible:outline-brass-light focus-visible:-outline-offset-2";
  return (
    <nav aria-label={t.nav.quickAccess} className="fixed inset-x-0 bottom-0 z-30 bg-primary px-1 pb-[env(safe-area-inset-bottom)] text-primary-foreground lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map((it) => {
          const Icon = ICONS[it.icon];
          const active = isActive(pathname, it.href, it.href === rootHref);
          return (
            <li key={it.href}>
              <Link href={it.href} aria-current={active ? "page" : undefined} className={cn(cell, active && "font-bold text-brass-light hover:text-brass-light")}>
                <span className={cn("grid size-8 place-items-center rounded-full", it.primary && "-mt-5 size-12 bg-accent text-accent-foreground shadow-md ring-4 ring-primary")}>
                  <Icon className="size-5" />
                </span>
                {it.label}
              </Link>
            </li>
          );
        })}
        {more ? (
          <li>
            <Dialog.Root open={open} onOpenChange={setOpen}>
              <Dialog.Trigger asChild>
                <button type="button" className={cn(cell, overflowActive && "font-bold text-brass-light hover:text-brass-light")} aria-label={t.nav.moreLabel} aria-haspopup="dialog">
                  <span className="grid size-8 place-items-center rounded-full">
                    <Icons.Menu className="size-5" />
                  </span>
                  {t.nav.more}
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-primary/50 lg:hidden" />
                <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-[1.25rem] border-t border-border bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg lg:hidden">
                  <div className="mb-3 flex items-center justify-between">
                    <Dialog.Title className="type-title text-xl">{t.nav.menu}</Dialog.Title>
                    <Dialog.Close className="grid size-11 place-items-center rounded-full border border-border hover:bg-muted" aria-label={t.nav.closeMenu}>
                      <Icons.X className="size-5" />
                    </Dialog.Close>
                  </div>
                  <Dialog.Description className="sr-only">{t.nav.menuDescription}</Dialog.Description>
                  <SideNav items={nav} rootHref={rootHref} onNavigate={() => setOpen(false)} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
