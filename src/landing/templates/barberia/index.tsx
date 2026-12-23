import { AtSign, Clock, ExternalLink, MapPin, MessageCircle, Navigation, Phone, Scissors } from "lucide-react";
import { Oswald } from "next/font/google";
import type { CSSProperties, ReactNode } from "react";
import { t } from "@/i18n";
import { BookingWidget, MobileActionBar, SolidLink, StampRow } from "@/landing/shared/components";
import { aboutText, accentOn, hasContact, primaryActions, rewardText, sectionLinks, telHref } from "@/landing/shared/site";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { groupServices, whatsappUrl } from "@/server/modules/website/domain";

/**
 * Barbería: oscuro y de alto contraste, titulares condensados en mayúsculas (Oswald) y franjas de poste de
 * barbería como detalle. El color de marca resalta botones, precios y sellos si se lee sobre el carbón.
 */
const display = Oswald({ subsets: ["latin", "latin-ext"], weight: ["500", "600", "700"], variable: "--font-barber", display: "swap" });

const C = { bg: "#12100e", surface: "#1c1916", border: "#332d27", fg: "#f3ece2", muted: "#b9ad9e" } as const;
const FALLBACK_ACCENT = "#c8a15a";
const l = t.website.landing;
const th = t.website.themes.barberia;

const heading = "font-[family-name:var(--font-barber)] uppercase tracking-wide";

function Eyebrow({ children, accent }: { children: ReactNode; accent: string }) {
  return (
    <p className="mb-3 flex items-center gap-3 text-sm font-semibold uppercase tracking-[0.2em]" style={{ color: accent }}>
      <span aria-hidden className="h-px w-8" style={{ background: accent }} />
      {children}
    </p>
  );
}

function Section({ id, eyebrow, title, accent, children, alt }: { id?: string; eyebrow: string; title: string; accent: string; children: ReactNode; alt?: boolean }) {
  return (
    <section id={id} className="scroll-mt-20 px-5 py-16 sm:py-24" style={alt ? { background: C.surface } : undefined} aria-labelledby={id ? `${id}-t` : undefined}>
      <div className="mx-auto max-w-6xl">
        <Eyebrow accent={accent}>{eyebrow}</Eyebrow>
        <h2 id={id ? `${id}-t` : undefined} className={`${heading} mb-10 text-4xl font-bold sm:text-5xl`}>{title}</h2>
        {children}
      </div>
    </section>
  );
}

/** Franjas diagonales tipo poste de barbería, solo decorativas. */
function PoleStripes({ accent }: { accent: string }) {
  return (
    <div
      aria-hidden
      className="h-2 w-full"
      style={{ backgroundImage: `repeating-linear-gradient(135deg, ${accent} 0 14px, ${C.fg} 14px 28px, #9b2c2c 28px 42px, ${C.fg} 42px 56px)` }}
    />
  );
}

export function BarberiaTemplate({ site, logoUrl }: LandingProps) {
  const { business: b, content: c } = site;
  const accent = accentOn(C.bg, site, FALLBACK_ACCENT);
  const links = sectionLinks(site, { services: th.servicesTitle });
  const actions = primaryActions(site, th.bookCta);
  const about = aboutText(site);
  const firstHours = c.hours?.split(/\r?\n/)[0];

  return (
    <div className={`lp-root ${display.variable} min-h-dvh pb-24 sm:pb-0`} style={{ background: C.bg, color: C.fg } as CSSProperties}>
      <PoleStripes accent={accent} />
      <header className="sticky top-0 z-30 border-b px-5 backdrop-blur" style={{ background: `${C.bg}e6`, borderColor: C.border }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-3">
          <a href="#" className="flex min-h-11 min-w-0 items-center gap-3">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="size-10 shrink-0 rounded-full bg-white object-contain p-1" />
            ) : (
              <Scissors aria-hidden className="size-6 shrink-0" style={{ color: accent }} />
            )}
            <span className={`${heading} truncate text-xl font-semibold`}>{b.name}</span>
          </a>
          <nav aria-label={l.sections} className="hidden items-center gap-6 sm:flex">
            <ul className="flex gap-6 text-sm font-medium" style={{ color: C.muted }}>
              {links.map((x) => (
                <li key={x.href}>
                  <a href={x.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{x.label}</a>
                </li>
              ))}
            </ul>
            {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="min-h-11 rounded-none px-5 text-sm uppercase tracking-wider">{th.bookCta}</SolidLink> : null}
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden px-5">
          <div aria-hidden className="pointer-events-none absolute -right-24 top-10 size-[28rem] rounded-full opacity-20 blur-3xl" style={{ background: accent }} />
          <div className="relative mx-auto flex min-h-[72svh] max-w-6xl flex-col justify-center gap-7 py-16 sm:py-24">
            <Eyebrow accent={accent}>{t.enums.category[b.category]}</Eyebrow>
            <h1 className={`${heading} max-w-4xl text-[3.25rem] font-bold leading-[0.95] sm:text-[5.5rem]`}>{c.heroTitle ?? b.name}</h1>
            {c.heroSubtitle ? <p className="max-w-xl text-lg leading-relaxed sm:text-xl" style={{ color: C.muted }}>{c.heroSubtitle}</p> : null}
            <div className="flex flex-wrap gap-3">
              {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="rounded-none uppercase tracking-wider">{th.bookCta}</SolidLink> : null}
              {c.services.length > 0 ? (
                <a href={`#${SECTION_IDS.services}`} className="inline-flex min-h-12 cursor-pointer items-center border px-6 font-semibold uppercase tracking-wider transition-colors duration-200 hover:bg-white/5" style={{ borderColor: C.border }}>
                  {th.servicesTitle}
                </a>
              ) : null}
            </div>
            {firstHours || b.address ? (
              <ul className="mt-2 grid gap-2 text-sm sm:flex sm:gap-8" style={{ color: C.muted }}>
                {firstHours ? <li className="flex items-center gap-2"><Clock aria-hidden className="size-4" style={{ color: accent }} />{firstHours}</li> : null}
                {b.address ? <li className="flex items-center gap-2"><MapPin aria-hidden className="size-4" style={{ color: accent }} />{b.address.split(/\r?\n/)[0]}</li> : null}
              </ul>
            ) : null}
          </div>
        </section>

        {about ? (
          <Section eyebrow={th.aboutEyebrow} title={l.aboutTitle} accent={accent} alt>
            <p className="max-w-3xl whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{about}</p>
          </Section>
        ) : null}

        {c.services.length > 0 ? (
          <Section id={SECTION_IDS.services} eyebrow={th.servicesEyebrow} title={th.servicesTitle} accent={accent}>
            <div className="grid gap-12">
              {groupServices(c.services).map((g, gi) => (
                <div key={gi}>
                  {g.category ? <h3 className={`${heading} mb-4 text-2xl font-semibold`} style={{ color: accent }}>{g.category}</h3> : null}
                  <ul className="grid gap-x-12 sm:grid-cols-2">
                    {g.items.map((s, i) => (
                      <li key={i} className="flex items-start justify-between gap-4 border-b py-5" style={{ borderColor: C.border }}>
                        <div className="min-w-0">
                          <p className="text-lg font-semibold">{s.name}</p>
                          {s.description ? <p className="mt-1 text-sm leading-relaxed" style={{ color: C.muted }}>{s.description}</p> : null}
                        </div>
                        {s.price ? <p className={`${heading} shrink-0 text-xl font-semibold`} style={{ color: accent }}>{s.price}</p> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        {site.programs.length > 0 ? (
          <Section id={SECTION_IDS.loyalty} eyebrow={th.loyaltyEyebrow} title={l.loyaltyTitle} accent={accent} alt>
            <p className="-mt-4 mb-8 max-w-2xl text-lg" style={{ color: C.muted }}>{l.loyaltyDescription}</p>
            <ul className={`grid gap-5 ${site.programs.length > 1 ? "md:grid-cols-2" : "max-w-xl"}`}>
              {site.programs.map((p) => (
                <li key={p.id} className="flex flex-col gap-5 border p-6" style={{ borderColor: C.border, background: C.bg }}>
                  <div>
                    <h3 className={`${heading} text-2xl font-semibold`}>{p.name}</h3>
                    <p className="mt-2 leading-relaxed" style={{ color: C.muted }}>{rewardText(p)}</p>
                  </div>
                  <StampRow count={p.stampsRequired} color={accent} empty={C.border} />
                  <div>
                    <SolidLink href={p.joinUrl} color={accent} className="rounded-none uppercase tracking-wider">{l.loyaltyCta}</SolidLink>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-6">
              <a href={site.myCardsUrl} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" style={{ color: C.muted }}>{l.myCards}</a>
            </p>
          </Section>
        ) : null}

        {site.booking ? (
          <Section id={SECTION_IDS.booking} eyebrow={th.bookingEyebrow} title={th.bookingTitle} accent={accent}>
            <BookingWidget site={site} accent={accent} className="max-w-xl rounded-none" />
          </Section>
        ) : null}

        {hasContact(site) ? (
          <Section id={SECTION_IDS.contact} eyebrow={th.contactEyebrow} title={l.contactTitle} accent={accent} alt>
            <div className="grid gap-10 md:grid-cols-2">
              <ul className="grid content-start gap-4 text-lg">
                {b.address ? <li className="flex gap-3"><MapPin aria-hidden className="mt-1 size-5 shrink-0" style={{ color: accent }} /><span className="whitespace-pre-line">{b.address}</span></li> : null}
                {b.phone ? (
                  <li><a href={telHref(b.phone)} className="flex min-h-11 items-center gap-3 hover:underline"><Phone aria-hidden className="size-5" style={{ color: accent }} />{b.phone}</a></li>
                ) : null}
                {c.whatsapp ? (
                  <li><a href={whatsappUrl(c.whatsapp)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 hover:underline"><MessageCircle aria-hidden className="size-5" style={{ color: accent }} />{l.whatsapp}</a></li>
                ) : null}
                {c.mapUrl ? (
                  <li><a href={c.mapUrl} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 hover:underline"><Navigation aria-hidden className="size-5" style={{ color: accent }} />{l.map}</a></li>
                ) : null}
                {c.instagram ? (
                  <li><a href={`https://www.instagram.com/${c.instagram}`} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 hover:underline"><AtSign aria-hidden className="size-5" style={{ color: accent }} />{c.instagram}</a></li>
                ) : null}
                {c.facebook ? (
                  <li><a href={c.facebook} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 hover:underline"><ExternalLink aria-hidden className="size-5" style={{ color: accent }} />Facebook</a></li>
                ) : null}
              </ul>
              {c.hours ? (
                <div className="border p-6" style={{ borderColor: C.border }}>
                  <h3 className={`${heading} mb-3 flex items-center gap-2 text-xl font-semibold`}><Clock aria-hidden className="size-5" style={{ color: accent }} />{l.hoursTitle}</h3>
                  <p className="whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{c.hours}</p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}
      </main>

      <footer className="border-t px-5 py-8 text-sm" style={{ borderColor: C.border, color: C.muted }}>
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3">
          <p>© {new Date().getFullYear()} {b.name}</p>
          <p>{l.poweredBy}</p>
        </div>
      </footer>
      <MobileActionBar actions={actions} accent={accent} background={C.bg} foreground={C.fg} border={C.border} />
    </div>
  );
}
