"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Icons from "lucide-react";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  primary?: boolean;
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
  barbershop: Icons.Scissors,
};

function isActive(pathname: string, href: string, exact: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

export function SideNav({ items, rootHref }: { items: NavItem[]; rootHref: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Principal" className="grid gap-0.5">
      {items.map((it) => {
        const Icon = ICONS[it.icon];
        const active = isActive(pathname, it.href, it.href === rootHref);
        return (
          <Link
            key={it.href}
            href={it.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground",
              active && "bg-ink-soft font-semibold text-primary hover:bg-ink-soft hover:text-primary",
            )}
          >
            <Icon className="size-4" />
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Barra inferior en móvil: máximo 5 accesos, con "Escanear" destacado. */
export function BottomNav({ items, rootHref }: { items: NavItem[]; rootHref: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Accesos rápidos" className="fixed inset-x-0 bottom-0 z-30 border-t bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="grid grid-cols-5">
        {items.slice(0, 5).map((it) => {
          const Icon = ICONS[it.icon];
          const active = isActive(pathname, it.href, it.href === rootHref);
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground", active && "font-semibold text-primary")}
              >
                <span className={cn("grid size-8 place-items-center rounded-full", it.primary && "size-12 -mt-5 bg-primary text-primary-foreground ring-4 ring-background")}>
                  <Icon className="size-5" />
                </span>
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
