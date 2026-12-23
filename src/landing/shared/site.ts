/** Reglas comunes a todas las plantillas: qué secciones tienen contenido, enlaces y colores legibles. */
import { contrast } from "@/lib/color";
import { t } from "@/i18n";
import { whatsappUrl } from "@/server/modules/website/domain";
import { SECTION_IDS, type LandingProps } from "../types";

type Site = LandingProps["site"];

export function hasContact({ business: b, content: c }: Site): boolean {
  return Boolean(b.address || b.phone || c.hours || c.whatsapp || c.instagram || c.facebook || c.mapUrl);
}

export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

export function rewardText(p: Site["programs"][number]): string {
  return p.description ?? t.website.landing.loyaltyReward.replace("{n}", String(p.stampsRequired)).replace("{premio}", p.rewardDescription);
}

export function aboutText(site: Site): string | null {
  return site.content.about ?? site.business.description ?? null;
}

export interface NavLink {
  href: string;
  label: string;
}

/** Enlaces del menú: solo a las secciones que la página va a mostrar. */
export function sectionLinks(site: Site, labels: { services: string; loyalty?: string; booking?: string; contact?: string }): NavLink[] {
  const l = t.website.landing;
  return [
    site.content.services.length > 0 ? { href: `#${SECTION_IDS.services}`, label: labels.services } : null,
    site.programs.length > 0 ? { href: `#${SECTION_IDS.loyalty}`, label: labels.loyalty ?? l.navLoyalty } : null,
    site.booking ? { href: `#${SECTION_IDS.booking}`, label: labels.booking ?? l.navBooking } : null,
    hasContact(site) ? { href: `#${SECTION_IDS.contact}`, label: labels.contact ?? l.navContact } : null,
  ].filter((x): x is NavLink => x !== null);
}

export interface Action {
  href: string;
  label: string;
  kind: "book" | "card" | "whatsapp" | "call";
  external?: boolean;
}

/**
 * Las dos acciones más útiles para la barra fija del móvil: reservar (o, sin reservas, WhatsApp o llamar) y la
 * tarjeta de fidelidad. Lista vacía si no hay nada que hacer.
 */
export function primaryActions(site: Site, bookLabel: string): Action[] {
  const l = t.website.landing;
  const first: Action | null = site.booking
    ? { href: `#${SECTION_IDS.booking}`, label: bookLabel, kind: "book" }
    : site.content.whatsapp
      ? { href: whatsappUrl(site.content.whatsapp), label: l.whatsapp, kind: "whatsapp", external: true }
      : site.business.phone
        ? { href: telHref(site.business.phone), label: l.callCta, kind: "call" }
        : null;
  const second: Action | null = site.programs.length > 0 ? { href: `#${SECTION_IDS.loyalty}`, label: l.myCardCta, kind: "card" } : null;
  return [first, second].filter((x): x is Action => x !== null);
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Color de marca para resaltar sobre el fondo de la plantilla: el de más contraste entre el principal y el
 * secundario, si llega a 3:1 (elementos gráficos y texto grande, WCAG 1.4.11); si ninguno llega, el de reserva.
 */
export function accentOn(background: string, site: Site, fallback: string): string {
  const best = [site.business.primaryColor, site.business.secondaryColor]
    .filter((c) => HEX.test(c))
    .map((c) => ({ c, k: contrast(c, background) }))
    .sort((a, b) => b.k - a.k)[0];
  return best && best.k >= 3 ? best.c : fallback;
}
