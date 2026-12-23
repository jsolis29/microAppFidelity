import { AtSign, Clock, ExternalLink, Flower2, Leaf, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { Lora, Raleway } from "next/font/google";
import type { ReactNode } from "react";
import { t } from "@/i18n";
import { BookingWidget, MobileActionBar, SolidLink, StampRow } from "@/landing/shared/components";
import { aboutText, accentOn, hasContact, primaryActions, rewardText, sectionLinks, telHref } from "@/landing/shared/site";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { groupServices, whatsappUrl } from "@/server/modules/website/domain";

/**
 * Spa / estética: claro y sereno (arena y marfil), serif suave para titulares (Lora) y Raleway para leer, bordes
 * muy redondeados y manchas difusas con los colores de la marca. Sin animaciones bruscas.
 */
const serif = Lora({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600"], style: ["normal", "italic"], variable: "--font-spa-serif", display: "swap" });
const sans = Raleway({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], variable: "--font-spa-sans", display: "swap" });

const C = { bg: "#f7f2ec", surface: "#fffdfa", border: "#e6dbcf", fg: "#3b3330", muted: "#6f625a" } as const;
const FALLBACK_ACCENT = "#6f8467";
const l = t.website.landing;
const th = t.website.themes.spa;
const title = "font-[family-name:var(--font-spa-serif)] font-medium";

function Section({ id, eyebrow, heading, children, alt, center }: { id?: string; eyebrow: string; heading: string; children: ReactNode; alt?: boolean; center?: boolean }) {
  return (
    <section id={id} className="scroll-mt-20 px-5 py-16 sm:py-24" style={alt ? { background: C.surface } : undefined} aria-labelledby={id ? `${id}-t` : undefined}>
      <div className={`mx-auto max-w-6xl ${center ? "text-center" : ""}`}>
        <p className="mb-3 text-sm font-semibold uppercase tracking-[0.18em]" style={{ color: C.muted }}>{eyebrow}</p>
        <h2 id={id ? `${id}-t` : undefined} className={`${title} mb-10 text-4xl leading-tight sm:text-5xl`}>{heading}</h2>
        {children}
      </div>
    </section>
  );
}

function ContactRow({ href, icon, children, accent }: { href?: string; icon: ReactNode; children: ReactNode; accent: string }) {
  const inner = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: `${accent}1f`, color: accent }}>{icon}</span>
      <span className="min-w-0 whitespace-pre-line">{children}</span>
    </>
  );
  return (
    <li>
      {href ? (
        <a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel={href.startsWith("http") ? "noopener noreferrer" : undefined} className="flex min-h-11 items-center gap-3 rounded-xl hover:underline">{inner}</a>
      ) : (
        <div className="flex min-h-11 items-center gap-3">{inner}</div>
      )}
    </li>
  );
}

export function SpaTemplate({ site, logoUrl }: LandingProps) {
  const { business: b, content: c } = site;
  const accent = accentOn(C.bg, site, FALLBACK_ACCENT);
  const links = sectionLinks(site, { services: th.servicesTitle });
  const actions = primaryActions(site, th.bookCta);
  const about = aboutText(site);

  return (
    <div className={`lp-root ${serif.variable} ${sans.variable} min-h-dvh pb-24 [font-variant-numeric:lining-nums_proportional-nums] font-[family-name:var(--font-spa-sans)] sm:pb-0`} style={{ background: C.bg, color: C.fg }}>
      <header className="sticky top-0 z-30 border-b px-5 backdrop-blur" style={{ background: `${C.bg}e0`, borderColor: C.border }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-3">
          <a href="#" className="flex min-h-11 min-w-0 items-center gap-3">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="size-10 shrink-0 rounded-full bg-white object-contain p-1" />
            ) : (
              <Flower2 aria-hidden className="size-6 shrink-0" style={{ color: accent }} />
            )}
            <span className={`${title} truncate text-xl`}>{b.name}</span>
          </a>
          <nav aria-label={l.sections} className="hidden items-center gap-6 sm:flex">
            <ul className="flex gap-6 text-sm font-medium" style={{ color: C.muted }}>
              {links.map((x) => (
                <li key={x.href}><a href={x.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{x.label}</a></li>
              ))}
            </ul>
            {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="min-h-11 rounded-full px-5 text-sm">{th.bookCta}</SolidLink> : null}
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden px-5">
          <div aria-hidden className="pointer-events-none absolute -left-32 -top-24 size-[26rem] rounded-full opacity-40 blur-3xl" style={{ background: `color-mix(in srgb, ${b.secondaryColor} 45%, white)` }} />
          <div aria-hidden className="pointer-events-none absolute -bottom-32 -right-24 size-[30rem] rounded-full opacity-40 blur-3xl" style={{ background: `color-mix(in srgb, ${accent} 35%, white)` }} />
          <div className="relative mx-auto flex min-h-[70svh] max-w-3xl flex-col items-center justify-center gap-6 py-20 text-center sm:py-28">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={`Logo de ${b.name}`} className="size-24 rounded-full bg-white object-contain p-2 shadow-sm" />
            ) : null}
            <p className="text-sm font-semibold uppercase tracking-[0.2em]" style={{ color: C.muted }}>{t.enums.category[b.category]}</p>
            <h1 className={`${title} text-[2.75rem] leading-[1.1] sm:text-[4.25rem]`}>{c.heroTitle ?? b.name}</h1>
            {c.heroSubtitle ? <p className="max-w-xl text-lg leading-relaxed" style={{ color: C.muted }}>{c.heroSubtitle}</p> : null}
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={accent} className="rounded-full">{th.bookCta}</SolidLink> : null}
              {c.services.length > 0 ? (
                <a href={`#${SECTION_IDS.services}`} className="inline-flex min-h-12 cursor-pointer items-center rounded-full border px-6 font-semibold transition-colors duration-200 hover:bg-white/60" style={{ borderColor: C.border }}>
                  {th.servicesTitle}
                </a>
              ) : null}
            </div>
          </div>
        </section>

        {about ? (
          <Section eyebrow={th.aboutEyebrow} heading={l.aboutTitle} alt center>
            <Leaf aria-hidden className="mx-auto -mt-4 mb-6 size-6" style={{ color: accent }} />
            <p className="mx-auto max-w-2xl whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{about}</p>
          </Section>
        ) : null}

        {c.services.length > 0 ? (
          <Section id={SECTION_IDS.services} eyebrow={th.servicesEyebrow} heading={th.servicesTitle}>
            <div className="grid gap-12">
              {groupServices(c.services).map((g, gi) => (
                <div key={gi}>
                  {g.category ? <h3 className={`${title} mb-5 text-2xl italic`}>{g.category}</h3> : null}
                  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {g.items.map((s, i) => (
                      <li key={i} className="flex flex-col gap-3 rounded-3xl border p-6 shadow-[0_1px_2px_rgba(59,51,48,0.04),0_8px_24px_-12px_rgba(59,51,48,0.12)]" style={{ background: C.surface, borderColor: C.border }}>
                        <div className="flex items-start justify-between gap-3">
                          <p className={`${title} text-xl`}>{s.name}</p>
                          {s.price ? <span className="shrink-0 rounded-full px-3 py-1 text-sm font-semibold" style={{ background: `${accent}1f`, color: C.fg }}>{s.price}</span> : null}
                        </div>
                        {s.description ? <p className="text-[0.9375rem] leading-relaxed" style={{ color: C.muted }}>{s.description}</p> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        {site.programs.length > 0 ? (
          <Section id={SECTION_IDS.loyalty} eyebrow={th.loyaltyEyebrow} heading={l.loyaltyTitle} alt>
            <p className="-mt-4 mb-8 max-w-2xl text-lg" style={{ color: C.muted }}>{l.loyaltyDescription}</p>
            <ul className={`grid gap-5 ${site.programs.length > 1 ? "md:grid-cols-2" : "max-w-xl"}`}>
              {site.programs.map((p) => (
                <li key={p.id} className="flex flex-col gap-5 rounded-3xl border p-7" style={{ borderColor: C.border, background: `linear-gradient(150deg, ${C.surface} 0%, ${accent}14 100%)` }}>
                  <div>
                    <h3 className={`${title} text-2xl`}>{p.name}</h3>
                    <p className="mt-2 leading-relaxed" style={{ color: C.muted }}>{rewardText(p)}</p>
                  </div>
                  <StampRow count={p.stampsRequired} color={accent} empty={C.border} />
                  <div><SolidLink href={p.joinUrl} color={accent} className="rounded-full">{l.loyaltyCta}</SolidLink></div>
                </li>
              ))}
            </ul>
            <p className="mt-6"><a href={site.myCardsUrl} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" style={{ color: C.muted }}>{l.myCards}</a></p>
          </Section>
        ) : null}

        {site.booking ? (
          <Section id={SECTION_IDS.booking} eyebrow={th.bookingEyebrow} heading={th.bookingTitle}>
            <div className="grid gap-10 lg:grid-cols-[1fr_1.2fr] lg:items-start">
              <ol className="grid gap-5">
                {l.bookingSteps.map((step, i) => (
                  <li key={i} className="flex items-center gap-4 text-lg">
                    <span className={`${title} grid size-11 shrink-0 place-items-center rounded-full text-lg`} style={{ background: `${accent}1f`, color: C.fg }}>{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
              <BookingWidget site={site} accent={accent} className="rounded-3xl" />
            </div>
          </Section>
        ) : null}

        {hasContact(site) ? (
          <Section id={SECTION_IDS.contact} eyebrow={th.contactEyebrow} heading={l.contactTitle} alt>
            <div className="grid gap-8 md:grid-cols-2">
              <ul className="grid content-start gap-3 text-lg">
                {b.address ? <ContactRow icon={<MapPin className="size-5" />} accent={accent}>{b.address}</ContactRow> : null}
                {b.phone ? <ContactRow href={telHref(b.phone)} icon={<Phone className="size-5" />} accent={accent}>{b.phone}</ContactRow> : null}
                {c.whatsapp ? <ContactRow href={whatsappUrl(c.whatsapp)} icon={<MessageCircle className="size-5" />} accent={accent}>{l.whatsapp}</ContactRow> : null}
                {c.mapUrl ? <ContactRow href={c.mapUrl} icon={<Navigation className="size-5" />} accent={accent}>{l.map}</ContactRow> : null}
                {c.instagram ? <ContactRow href={`https://www.instagram.com/${c.instagram}`} icon={<AtSign className="size-5" />} accent={accent}>{c.instagram}</ContactRow> : null}
                {c.facebook ? <ContactRow href={c.facebook} icon={<ExternalLink className="size-5" />} accent={accent}>Facebook</ContactRow> : null}
              </ul>
              {c.hours ? (
                <div className="rounded-3xl border p-7" style={{ borderColor: C.border, background: C.bg }}>
                  <h3 className={`${title} mb-3 flex items-center gap-2 text-2xl`}><Clock aria-hidden className="size-5" style={{ color: accent }} />{l.hoursTitle}</h3>
                  <p className="whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{c.hours}</p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}
      </main>

      <footer className="px-5 py-10 text-center text-sm" style={{ color: C.muted }}>
        <p className={`${title} mb-1 text-lg`} style={{ color: C.fg }}>{b.name}</p>
        <p>© {new Date().getFullYear()} · {l.poweredBy}</p>
      </footer>
      <MobileActionBar actions={actions} accent={accent} background={C.surface} foreground={C.fg} border={C.border} />
    </div>
  );
}
