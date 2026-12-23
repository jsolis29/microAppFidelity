import { AtSign, ChefHat, Clock, ExternalLink, MapPin, MessageCircle, Navigation, Phone, UtensilsCrossed } from "lucide-react";
import { Karla, Playfair_Display } from "next/font/google";
import type { ReactNode } from "react";
import { t } from "@/i18n";
import { BookingWidget, MobileActionBar, SolidLink, StampRow } from "@/landing/shared/components";
import { aboutText, accentOn, hasContact, primaryActions, rewardText, sectionLinks, telHref } from "@/landing/shared/site";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { groupServices, whatsappUrl, type WebsiteService } from "@/server/modules/website/domain";

/**
 * Restaurante: crema cálido, Playfair Display para titulares y Karla para leer. El menú se dibuja como una carta
 * impresa (puntos entre el plato y el precio). La tarjeta de fidelidad va en una franja oscura para variar el ritmo.
 */
const serif = Playfair_Display({ subsets: ["latin", "latin-ext"], weight: ["500", "600", "700"], style: ["normal", "italic"], variable: "--font-resto-serif", display: "swap" });
const sans = Karla({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], variable: "--font-resto-sans", display: "swap" });

const C = { bg: "#fbf6ee", surface: "#fffdf8", border: "#e7d8c5", fg: "#2b1d14", muted: "#6b5646", dark: "#2b1d14", onDark: "#f6ecdf", onDarkMuted: "#cdbba6" } as const;
const FALLBACK_ACCENT = "#9a3b26";
const FALLBACK_ACCENT_DARK = "#e0a458";
const l = t.website.landing;
const th = t.website.themes.restaurante;
const title = "font-[family-name:var(--font-resto-serif)]";

function Ornament({ color }: { color: string }) {
  return (
    <div aria-hidden className="mx-auto mb-8 flex max-w-xs items-center gap-4" style={{ color }}>
      <span className="h-px flex-1 bg-current opacity-40" />
      <UtensilsCrossed className="size-5" />
      <span className="h-px flex-1 bg-current opacity-40" />
    </div>
  );
}

function Section({ id, eyebrow, heading, children, alt, accent }: { id?: string; eyebrow: string; heading: string; children: ReactNode; alt?: boolean; accent: string }) {
  return (
    <section id={id} className="scroll-mt-20 px-5 py-16 sm:py-24" style={alt ? { background: C.surface } : undefined} aria-labelledby={id ? `${id}-t` : undefined}>
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 text-center">
          <p className={`${title} mb-2 text-lg italic`} style={{ color: accent }}>{eyebrow}</p>
          <h2 id={id ? `${id}-t` : undefined} className={`${title} text-4xl font-semibold sm:text-5xl`}>{heading}</h2>
        </div>
        {children}
      </div>
    </section>
  );
}

/** Plato de la carta: nombre, puntos y precio en una línea; la descripción debajo. */
function MenuItem({ s }: { s: WebsiteService }) {
  return (
    <li className="py-3">
      <div className="flex items-baseline gap-3">
        <span className={`${title} text-lg font-semibold`}>{s.name}</span>
        {s.price ? (
          <>
            <span aria-hidden className="mb-1 min-w-6 flex-1 border-b-2 border-dotted" style={{ borderColor: C.border }} />
            <span className="shrink-0 font-semibold">{s.price}</span>
          </>
        ) : null}
      </div>
      {s.description ? <p className="mt-1 text-[0.9375rem] leading-relaxed" style={{ color: C.muted }}>{s.description}</p> : null}
    </li>
  );
}

export function RestauranteTemplate({ site, logoUrl }: LandingProps) {
  const { business: b, content: c } = site;
  const accent = accentOn(C.bg, site, FALLBACK_ACCENT);
  const accentDark = accentOn(C.dark, site, FALLBACK_ACCENT_DARK);
  const links = sectionLinks(site, { services: th.servicesTitle });
  const actions = primaryActions(site, th.bookCta);
  const about = aboutText(site);
  const preview = c.services.slice(0, 4);
  const firstHours = c.hours?.split(/\r?\n/)[0];

  return (
    <div className={`lp-root ${serif.variable} ${sans.variable} min-h-dvh pb-24 [font-variant-numeric:lining-nums_proportional-nums] font-[family-name:var(--font-resto-sans)] sm:pb-0`} style={{ background: C.bg, color: C.fg }}>
      <header className="sticky top-0 z-30 border-b px-5 backdrop-blur" style={{ background: `${C.bg}e6`, borderColor: C.border }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-3">
          <a href="#" className="flex min-h-11 min-w-0 items-center gap-3">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="size-10 shrink-0 rounded-full bg-white object-contain p-1" />
            ) : (
              <ChefHat aria-hidden className="size-6 shrink-0" style={{ color: accent }} />
            )}
            <span className={`${title} truncate text-xl font-semibold`}>{b.name}</span>
          </a>
          <nav aria-label={l.sections} className="hidden items-center gap-6 sm:flex">
            <ul className="flex gap-6 text-sm font-semibold" style={{ color: C.muted }}>
              {links.map((x) => (
                <li key={x.href}><a href={x.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{x.label}</a></li>
              ))}
            </ul>
            {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="min-h-11 rounded-md px-5 text-sm">{th.bookCta}</SolidLink> : null}
          </nav>
        </div>
      </header>

      <main>
        {/* Hero: presentación a la izquierda y un adelanto de la carta a la derecha. */}
        <section className="px-5">
          <div className="mx-auto grid max-w-6xl items-center gap-12 py-16 sm:py-24 lg:grid-cols-[1.15fr_1fr]">
            <div className="flex flex-col gap-6">
              <p className={`${title} text-xl italic`} style={{ color: accent }}>{t.enums.category[b.category]}</p>
              <h1 className={`${title} text-[3rem] font-semibold leading-[1.05] sm:text-[4.5rem]`}>{c.heroTitle ?? b.name}</h1>
              {c.heroSubtitle ? <p className="max-w-xl text-lg leading-relaxed" style={{ color: C.muted }}>{c.heroSubtitle}</p> : null}
              <div className="flex flex-wrap gap-3">
                {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="rounded-md">{th.bookCta}</SolidLink> : null}
                {c.services.length > 0 ? (
                  <a href={`#${SECTION_IDS.services}`} className="inline-flex min-h-12 cursor-pointer items-center rounded-md border-2 px-6 font-semibold transition-colors duration-200 hover:bg-white" style={{ borderColor: C.fg }}>
                    {th.servicesTitle}
                  </a>
                ) : null}
              </div>
              {firstHours ? <p className="flex items-center gap-2 text-sm" style={{ color: C.muted }}><Clock aria-hidden className="size-4" style={{ color: accent }} />{firstHours}</p> : null}
            </div>
            {/* Solo en pantallas anchas: en el móvil la carta completa viene justo después. */}
            {preview.length > 0 ? (
              <div className="relative hidden lg:block">
                <div aria-hidden className="absolute inset-0 translate-x-3 translate-y-3 rounded-sm" style={{ background: accent, opacity: 0.18 }} />
                <div className="relative rounded-sm border-2 p-7 sm:p-9" style={{ background: C.surface, borderColor: C.fg }}>
                  <p className={`${title} text-center text-2xl font-semibold`}>{th.servicesTitle}</p>
                  <Ornament color={accent} />
                  <ul className="-mt-4">
                    {preview.map((s, i) => <MenuItem key={i} s={s} />)}
                  </ul>
                  {c.services.length > preview.length ? (
                    <a href={`#${SECTION_IDS.services}`} className={`${title} mt-4 inline-flex min-h-11 items-center italic underline underline-offset-4`} style={{ color: accent }}>
                      {th.servicesEyebrow} →
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {about ? (
          <Section eyebrow={th.aboutEyebrow} heading={l.aboutTitle} accent={accent} alt>
            <Ornament color={accent} />
            <p className="mx-auto max-w-2xl whitespace-pre-line text-center text-lg leading-relaxed" style={{ color: C.muted }}>{about}</p>
          </Section>
        ) : null}

        {c.services.length > 0 ? (
          <Section id={SECTION_IDS.services} eyebrow={th.servicesEyebrow} heading={th.servicesTitle} accent={accent}>
            <div className="mx-auto grid max-w-5xl gap-x-16 gap-y-10 md:grid-cols-2">
              {groupServices(c.services).map((g, gi) => (
                <div key={gi} className="break-inside-avoid">
                  {g.category ? (
                    <h3 className={`${title} mb-2 border-b pb-2 text-2xl font-semibold italic`} style={{ borderColor: C.border, color: accent }}>{g.category}</h3>
                  ) : null}
                  <ul>{g.items.map((s, i) => <MenuItem key={i} s={s} />)}</ul>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        {site.programs.length > 0 ? (
          <section id={SECTION_IDS.loyalty} className="scroll-mt-20 px-5 py-16 sm:py-24" style={{ background: C.dark, color: C.onDark }} aria-labelledby="tarjeta-t">
            <div className="mx-auto max-w-6xl">
              <div className="mb-10 text-center">
                <p className={`${title} mb-2 text-lg italic`} style={{ color: accentDark }}>{th.loyaltyEyebrow}</p>
                <h2 id="tarjeta-t" className={`${title} text-4xl font-semibold sm:text-5xl`}>{l.loyaltyTitle}</h2>
                <p className="mx-auto mt-4 max-w-xl text-lg" style={{ color: C.onDarkMuted }}>{l.loyaltyDescription}</p>
              </div>
              <ul className={`mx-auto grid gap-5 ${site.programs.length > 1 ? "max-w-4xl md:grid-cols-2" : "max-w-md"}`}>
                {site.programs.map((p) => (
                  <li key={p.id} className="flex flex-col items-center gap-5 rounded-sm border p-7 text-center" style={{ borderColor: `${C.onDark}33` }}>
                    <div>
                      <h3 className={`${title} text-2xl font-semibold`}>{p.name}</h3>
                      <p className="mt-2 leading-relaxed" style={{ color: C.onDarkMuted }}>{rewardText(p)}</p>
                    </div>
                    <StampRow count={p.stampsRequired} color={accentDark} empty={`${C.onDark}55`} className="justify-center" />
                    <SolidLink href={p.joinUrl} color={accentDark} className="rounded-md">{l.loyaltyCta}</SolidLink>
                  </li>
                ))}
              </ul>
              <p className="mt-6 text-center"><a href={site.myCardsUrl} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" style={{ color: C.onDarkMuted }}>{l.myCards}</a></p>
            </div>
          </section>
        ) : null}

        {site.booking ? (
          <Section id={SECTION_IDS.booking} eyebrow={th.bookingEyebrow} heading={th.bookingTitle} accent={accent}>
            <div className="mx-auto grid max-w-5xl gap-10 lg:grid-cols-[1fr_1.3fr] lg:items-start">
              <ol className="grid gap-5">
                {l.bookingSteps.map((step, i) => (
                  <li key={i} className="flex items-center gap-4 text-lg">
                    <span className={`${title} grid size-11 shrink-0 place-items-center rounded-full border-2 text-lg font-semibold`} style={{ borderColor: accent, color: C.fg }}>{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
              <BookingWidget site={site} accent={accent} className="rounded-sm" />
            </div>
          </Section>
        ) : null}

        {hasContact(site) ? (
          <Section id={SECTION_IDS.contact} eyebrow={th.contactEyebrow} heading={l.contactTitle} accent={accent} alt>
            <div className="mx-auto grid max-w-5xl gap-10 text-center md:grid-cols-3">
              {b.address || c.mapUrl ? (
                <div className="grid content-start justify-items-center gap-2">
                  <MapPin aria-hidden className="size-6" style={{ color: accent }} />
                  {b.address ? <p className="whitespace-pre-line text-lg">{b.address}</p> : null}
                  {c.mapUrl ? <a href={c.mapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold underline underline-offset-4"><Navigation aria-hidden className="size-4" />{l.map}</a> : null}
                </div>
              ) : null}
              {c.hours ? (
                <div className="grid content-start justify-items-center gap-2">
                  <Clock aria-hidden className="size-6" style={{ color: accent }} />
                  <p className={`${title} text-xl font-semibold`}>{l.hoursTitle}</p>
                  <p className="whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{c.hours}</p>
                </div>
              ) : null}
              {b.phone || c.whatsapp || c.instagram || c.facebook ? (
                <ul className="grid content-start justify-items-center gap-1">
                  <li aria-hidden><Phone className="mb-1 size-6" style={{ color: accent }} /></li>
                  {b.phone ? <li><a href={telHref(b.phone)} className="inline-flex min-h-11 items-center text-lg hover:underline">{b.phone}</a></li> : null}
                  {c.whatsapp ? <li><a href={whatsappUrl(c.whatsapp)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 hover:underline"><MessageCircle aria-hidden className="size-4" />{l.whatsapp}</a></li> : null}
                  {c.instagram ? <li><a href={`https://www.instagram.com/${c.instagram}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 hover:underline"><AtSign aria-hidden className="size-4" />{c.instagram}</a></li> : null}
                  {c.facebook ? <li><a href={c.facebook} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 hover:underline"><ExternalLink aria-hidden className="size-4" />Facebook</a></li> : null}
                </ul>
              ) : null}
            </div>
          </Section>
        ) : null}
      </main>

      <footer className="px-5 py-10 text-center text-sm" style={{ background: C.dark, color: C.onDarkMuted }}>
        <p className={`${title} mb-1 text-xl font-semibold`} style={{ color: C.onDark }}>{b.name}</p>
        <p>© {new Date().getFullYear()} · {l.poweredBy}</p>
      </footer>
      <MobileActionBar actions={actions} accent={accent} background={C.surface} foreground={C.fg} border={C.border} />
    </div>
  );
}
