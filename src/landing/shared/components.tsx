/** Piezas comunes a las plantillas. Los colores llegan por props o por las variables --lp-* de cada plantilla. */
import { CalendarDays, Gift, MessageCircle, Phone, Stamp } from "lucide-react";
import type { ReactNode } from "react";
import { PublicBooking } from "@/app/(public)/agendar/[token]/public-booking";
import { Alert } from "@/components/ui/misc";
import { formatMoney, t } from "@/i18n";
import { textOn } from "@/lib/color";
import { cn } from "@/lib/utils";
import type { LandingProps } from "../types";
import type { Action } from "./site";

type Site = LandingProps["site"];

export const ACTION_ICONS = { book: CalendarDays, card: Stamp, whatsapp: MessageCircle, call: Phone } as const;

/** El formulario para agendar (el mismo del enlace del negocio), sobre una tarjeta clara para que se lea en cualquier plantilla. */
export function BookingWidget({ site, accent, className }: { site: Site; accent: string; className?: string }) {
  const bk = site.booking;
  if (!bk) return null;
  return (
    <div className={cn("rounded-2xl border border-border bg-surface p-5 text-foreground shadow-sm sm:p-6", className)}>
      {bk.services.length === 0 || bk.professionals.length === 0 ? (
        <Alert tone="warning">{t.publicBooking.notReady}</Alert>
      ) : (
        <PublicBooking
          token={bk.token}
          accent={accent}
          services={bk.services.map((s) => ({ id: s.id, label: `${s.name} · ${s.durationMinutes} ${t.barbershop.minutes} · ${formatMoney(s.priceCents, bk.currency)}` }))}
          professionals={bk.professionals}
          timezone={bk.timezone}
          minDate={bk.today}
          maxDate={bk.maxDate}
        />
      )}
    </div>
  );
}

/** Botón-enlace con fondo de color y texto legible encima. */
export function SolidLink({ href, color, children, external, className }: { href: string; color: string; children: ReactNode; external?: boolean; className?: string }) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className={cn(
        "inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 px-6 text-base font-semibold transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none [&_svg]:size-5",
        className,
      )}
      style={{ background: color, color: textOn(color), outlineColor: color }}
    >
      {children}
    </a>
  );
}

/**
 * Barra fija abajo en el móvil con las acciones principales (reservar, tarjeta). Se oculta desde sm, donde el menú
 * superior ya las muestra. La página debe dejar espacio abajo (pb-24 sm:pb-0) para que no tape el pie.
 */
export function MobileActionBar({ actions, accent, background, foreground, border }: { actions: Action[]; accent: string; background: string; foreground: string; border: string }) {
  if (actions.length === 0) return null;
  return (
    <nav
      aria-label={t.website.landing.sections}
      className="fixed inset-x-0 bottom-0 z-40 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden"
      style={{ background, borderColor: border }}
    >
      <ul className={cn("mx-auto grid max-w-md gap-3", actions.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
        {actions.map((a, i) => {
          const Icon = ACTION_ICONS[a.kind];
          const solid = i === 0;
          return (
            <li key={a.href}>
              <a
                href={a.href}
                {...(a.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full text-[0.9375rem] font-semibold active:scale-[0.98] motion-reduce:transform-none"
                style={solid ? { background: accent, color: textOn(accent) } : { border: `1.5px solid ${border}`, color: foreground }}
              >
                <Icon aria-hidden className="size-5" />
                {a.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Fila de casillas de sellos: explica la tarjeta de un vistazo (las primeras ya selladas, la última es el premio).
 * Decorativa: el texto del programa ya dice cuántos sellos hacen falta.
 */
export function StampRow({ count, color, empty, filled = 2, className }: { count: number; color: string; empty: string; filled?: number; className?: string }) {
  const n = Math.max(2, Math.min(count, 10));
  return (
    <ol aria-hidden className={cn("flex flex-wrap gap-2", className)}>
      {Array.from({ length: n }, (_, i) => {
        const last = i === n - 1;
        const done = i < Math.min(filled, n - 1);
        return (
          <li
            key={i}
            className="grid size-9 place-items-center rounded-full border-2 sm:size-10"
            style={done ? { background: color, borderColor: color, color: textOn(color) } : { borderColor: last ? color : empty, color }}
          >
            {last ? <Gift className="size-4" /> : done ? <Stamp className="size-4" /> : null}
          </li>
        );
      })}
    </ol>
  );
}
