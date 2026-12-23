import { t } from "@/i18n";
import { textOn } from "@/lib/color";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { hasContact } from "@/landing/shared/site";

const l = t.website.landing;

export function Hero({ site, logoUrl }: LandingProps) {
  const { business: b, content } = site;
  const fg = textOn(b.primaryColor);
  const secondaryFg = textOn(b.secondaryColor);
  const links = [
    content.services.length > 0 ? { href: `#${SECTION_IDS.services}`, label: l.navServices } : null,
    site.programs.length > 0 ? { href: `#${SECTION_IDS.loyalty}`, label: l.navLoyalty } : null,
    site.booking ? { href: `#${SECTION_IDS.booking}`, label: l.navBooking } : null,
    hasContact(site) ? { href: `#${SECTION_IDS.contact}`, label: l.navContact } : null,
  ].filter((x) => x !== null);

  return (
    <header className="px-5" style={{ background: b.primaryColor, color: fg }}>
      <div className="mx-auto max-w-5xl">
        <nav aria-label="Secciones" className="flex flex-wrap items-center justify-between gap-3 py-4">
          <a href="#" className="flex min-h-11 items-center gap-3 font-semibold">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="size-10 rounded-md bg-surface object-contain p-1" />
            ) : null}
            <span className="truncate">{b.name}</span>
          </a>
          <ul className="flex flex-wrap gap-x-4 text-sm font-medium opacity-90">
            {links.map((x) => (
              <li key={x.href}>
                <a href={x.href} className="inline-flex min-h-11 items-center hover:underline">
                  {x.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid gap-5 pb-14 pt-8 sm:pb-20 sm:pt-12">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={`Logo de ${b.name}`} className="size-24 rounded-xl bg-surface object-contain p-2" />
          ) : null}
          <h1 className="type-display max-w-3xl break-words text-[2.5rem] leading-tight sm:text-[3.5rem]">{content.heroTitle ?? b.name}</h1>
          {content.heroSubtitle ? <p className="max-w-2xl text-lg opacity-90">{content.heroSubtitle}</p> : null}
          <div className="flex flex-wrap gap-3">
            {site.booking ? (
              <a
                href={`#${SECTION_IDS.booking}`}
                className="inline-flex min-h-12 items-center justify-center rounded-md px-6 text-base font-semibold"
                style={{ background: b.secondaryColor, color: secondaryFg }}
              >
                {l.bookCta}
              </a>
            ) : null}
            {site.programs.length > 0 ? (
              <a
                href={`#${SECTION_IDS.loyalty}`}
                className="inline-flex min-h-12 items-center justify-center rounded-md px-6 text-base font-semibold"
                style={{ border: `2px solid ${fg}`, color: fg }}
              >
                {l.loyaltyCta}
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
