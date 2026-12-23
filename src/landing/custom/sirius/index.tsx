import { AtSign, CalendarDays, Clock, ExternalLink, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { Bodoni_Moda, Jost } from "next/font/google";
import type { CSSProperties, ReactNode } from "react";
import { t } from "@/i18n";
import { BookingWidget, SolidLink, StampRow } from "@/landing/shared/components";
import { aboutText, hasContact, rewardText, sectionLinks, telHref } from "@/landing/shared/site";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { groupServices, whatsappUrl } from "@/server/modules/website/domain";

/**
 * A la medida: Sirius Clínica & Spa. Sigue sus piezas de Instagram: fondo de mármol blanco, titulares en serif
 * didona con degradado dorado, mayúsculas finas y espaciadas ("CLÍNICA & SPA"), etiquetas en rosa palo, precios en
 * cápsula blanca con letra dorada y el botón de WhatsApp en rosa. La paleta es fija (no usa los colores de marca):
 * es la de su identidad. Sin fotos: los adornos (hojas doradas, vetas, destellos) son SVG. A pedido del cliente, sin la
 * barra fija de acciones abajo en el móvil: reservar y WhatsApp están en la portada.
 */
const serif = Bodoni_Moda({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600"], style: ["normal", "italic"], variable: "--font-sirius-serif", display: "swap" });
const sans = Jost({ subsets: ["latin", "latin-ext"], weight: ["300", "400", "500", "600", "700"], variable: "--font-sirius-sans", display: "swap" });

/** Contrastes medidos sobre `bg`: fg 10.7:1, muted 5.1:1, goldText 5.1:1; texto blanco sobre `rose` 4.5:1. */
export const SIRIUS = {
  bg: "#fcf8f5",
  surface: "#ffffff",
  blush: "#f9dedb",
  blushStrong: "#f2c4c3",
  border: "#efe2dc",
  fg: "#4a3632",
  muted: "#7d6560",
  goldText: "#8a6420",
  rose: "#b85862",
} as const;
const C = SIRIUS;
const GOLD_GRADIENT = "linear-gradient(100deg, #8a6420 0%, #b48a3e 38%, #c9a35a 50%, #a77a2c 70%, #8a6420 100%)";
const l = t.website.landing;
const th = t.website.themes.sirius;
const serifCls = "font-[family-name:var(--font-sirius-serif)]";
const capsCls = "font-light uppercase tracking-[0.28em]";

/**
 * WhatsApp guardado (solo dígitos, con código de país) → como lo escriben ellos: "8749-9124". Un número de Costa
 * Rica pierde el 506; otro país queda con su código delante.
 */
export function siriusPhoneLabel(digits: string): string {
  const cr = /^506(\d{4})(\d{4})$/.exec(digits);
  if (cr) return `${cr[1]}-${cr[2]}`;
  return `+${digits}`;
}

/** Texto con el degradado dorado de sus titulares. Solo para texto grande (el tramo más claro no llega a 4.5:1). */
function Gold({ as: Tag = "span", className, children }: { as?: "span" | "h1" | "h2" | "h3" | "p"; className?: string; children: ReactNode }) {
  const style: CSSProperties = { backgroundImage: GOLD_GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" };
  return (
    <Tag className={className} style={style}>
      {children}
    </Tag>
  );
}

/** Rama de hojas doradas, como las de las esquinas de sus publicaciones. */
function LeafSprig({ className, flip }: { className?: string; flip?: boolean }) {
  const leaves = [
    [40, 150, -38], [62, 128, 32], [58, 104, -42], [80, 84, 28], [74, 60, -46], [96, 42, 22], [92, 20, -50],
  ] as const;
  return (
    <svg aria-hidden viewBox="0 0 140 200" className={className} style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <path d="M20 196 C 50 150, 70 100, 104 6" fill="none" stroke="url(#sirius-gold)" strokeWidth="2" strokeLinecap="round" />
      {leaves.map(([x, y, r], i) => (
        <ellipse key={i} cx={x} cy={y} rx="9" ry="22" fill="url(#sirius-gold)" opacity={0.55 + (i % 3) * 0.15} transform={`rotate(${r} ${x} ${y})`} />
      ))}
    </svg>
  );
}

/** Destello de cuatro puntas (la estrella dorada de sus piezas). */
function Sparkle({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} style={style}>
      <path d="M12 0 C13 8 16 11 24 12 C16 13 13 16 12 24 C11 16 8 13 0 12 C8 11 11 8 12 0 Z" fill="url(#sirius-gold)" />
    </svg>
  );
}

/** Vetas de mármol, muy suaves, para el fondo de la portada. */
function Marble() {
  return (
    <svg aria-hidden preserveAspectRatio="none" viewBox="0 0 400 300" className="pointer-events-none absolute inset-0 size-full opacity-60">
      <g fill="none" stroke="#e8dcd6" strokeWidth="0.8">
        <path d="M-10 60 C 80 90, 140 40, 230 80 S 360 120, 420 90" />
        <path d="M-10 180 C 60 160, 120 210, 200 190 S 330 150, 420 200" />
        <path d="M120 -10 C 140 60, 110 120, 160 170 S 210 260, 190 320" strokeWidth="0.5" />
        <path d="M300 -10 C 280 50, 320 110, 290 160" strokeWidth="0.5" />
      </g>
    </svg>
  );
}

function Section({ id, eyebrow, heading, children, tone, center }: { id?: string; eyebrow: string; heading: string; children: ReactNode; tone?: "white" | "blush"; center?: boolean }) {
  const background = tone === "white" ? C.surface : tone === "blush" ? `linear-gradient(180deg, ${C.blush} 0%, ${C.blushStrong} 100%)` : undefined;
  return (
    <section id={id} className="relative scroll-mt-20 overflow-hidden px-5 py-16 sm:py-24" style={background ? { background } : undefined} aria-labelledby={id ? `${id}-t` : undefined}>
      <div className={`relative mx-auto max-w-6xl ${center ? "text-center" : ""}`}>
        <p className={`${capsCls} mb-4 text-sm`} style={{ color: C.goldText }}>{eyebrow}</p>
        <Gold as="h2" className={`${serifCls} mb-10 pb-1 text-4xl leading-tight font-medium sm:text-6xl`}>
          <span id={id ? `${id}-t` : undefined}>{heading}</span>
        </Gold>
        {children}
      </div>
    </section>
  );
}

function ContactRow({ href, icon, children }: { href?: string; icon: ReactNode; children: ReactNode }) {
  const inner = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: C.blush, color: C.rose }}>{icon}</span>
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

export function SiriusTemplate({ site, logoUrl }: LandingProps) {
  const { business: b, content: c } = site;
  const links = sectionLinks(site, { services: th.servicesTitle });
  const about = aboutText(site);
  const whatsapp = c.whatsapp ? { href: whatsappUrl(c.whatsapp), label: siriusPhoneLabel(c.whatsapp) } : null;

  return (
    <div className={`lp-root ${serif.variable} ${sans.variable} min-h-dvh [font-variant-numeric:lining-nums_proportional-nums] font-[family-name:var(--font-sirius-sans)]`} style={{ background: C.bg, color: C.fg }}>
      {/* Degradado dorado compartido por los adornos SVG. */}
      <svg aria-hidden className="absolute size-0">
        <defs>
          <linearGradient id="sirius-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#a77a2c" />
            <stop offset="50%" stopColor="#d9b56a" />
            <stop offset="100%" stopColor="#8a6420" />
          </linearGradient>
        </defs>
      </svg>

      <header className="sticky top-0 z-30 border-b px-5 backdrop-blur" style={{ background: `${C.bg}e6`, borderColor: C.border }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-3">
          <a href="#" className="flex min-h-11 min-w-0 items-center gap-3">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="h-11 w-auto max-w-40 shrink-0 object-contain" />
            ) : (
              <Sparkle className="size-6 shrink-0" />
            )}
            <span className={`${serifCls} truncate text-xl font-medium ${logoUrl ? "sr-only" : ""}`}>{b.name}</span>
          </a>
          <nav aria-label={l.sections} className="hidden items-center gap-6 sm:flex">
            <ul className="flex gap-6 text-sm font-medium" style={{ color: C.muted }}>
              {links.map((x) => (
                <li key={x.href}><a href={x.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{x.label}</a></li>
              ))}
            </ul>
            {site.booking ? <SolidLink href={`#${SECTION_IDS.booking}`} color={C.rose} className="min-h-11 rounded-full px-5 text-sm">{th.bookCta}</SolidLink> : null}
          </nav>
        </div>
      </header>

      <main>
        {/* Portada: mármol, hojas doradas en las esquinas, logo y titular dorado. */}
        <section className="relative overflow-hidden px-5">
          <Marble />
          <LeafSprig className="pointer-events-none absolute -left-8 -top-6 h-32 w-auto opacity-90 sm:-left-6 sm:-top-4 sm:h-72 sm:opacity-100" flip />
          <LeafSprig className="pointer-events-none absolute -right-8 -top-2 h-28 w-auto rotate-12 opacity-90 sm:-right-4 sm:top-10 sm:h-64 sm:opacity-100" />
          <Sparkle className="pointer-events-none absolute bottom-16 right-[12%] hidden size-9 opacity-80 sm:block" />
          <Sparkle className="pointer-events-none absolute left-[14%] top-[38%] size-4 opacity-60" />
          <div className="relative mx-auto flex min-h-[72svh] max-w-3xl flex-col items-center justify-center gap-6 py-20 text-center sm:py-28">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={`Logo de ${b.name}`} className="h-24 w-auto max-w-[16rem] object-contain sm:h-32" />
            ) : null}
            {/* Su logo ya dice "CLÍNICA & SPA": el texto solo va cuando no hay logo. */}
            {logoUrl ? null : <p className={`${capsCls} text-sm sm:text-base`} style={{ color: C.goldText }}>{th.eyebrow}</p>}
            <Gold as="h1" className={`${serifCls} pb-2 text-[2.75rem] leading-[1.05] font-medium sm:text-[4.75rem]`}>{c.heroTitle ?? b.name}</Gold>
            {c.heroSubtitle ? <p className="max-w-xl text-lg leading-relaxed" style={{ color: C.muted }}>{c.heroSubtitle}</p> : null}
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              {site.booking ? (
                <SolidLink href={`#${SECTION_IDS.booking}`} color={C.rose} className="rounded-full shadow-[0_8px_20px_-8px_rgba(184,88,98,0.6)]">
                  <CalendarDays aria-hidden /> {th.bookCta}
                </SolidLink>
              ) : null}
              {whatsapp ? (
                <a href={whatsapp.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border-[1.5px] bg-white/70 px-6 font-semibold transition-colors duration-200 hover:bg-white" style={{ borderColor: "#d9b56a", color: C.goldText }}>
                  <MessageCircle aria-hidden className="size-5" /> {l.whatsapp}
                </a>
              ) : null}
            </div>
          </div>
        </section>

        {about ? (
          <Section eyebrow={th.aboutEyebrow} heading={l.aboutTitle} tone="white" center>
            <Sparkle className="mx-auto -mt-4 mb-6 size-6" />
            <p className="mx-auto max-w-2xl whitespace-pre-line text-lg leading-relaxed" style={{ color: C.muted }}>{about}</p>
          </Section>
        ) : null}

        {c.services.length > 0 ? (
          <Section id={SECTION_IDS.services} eyebrow={th.servicesEyebrow} heading={th.servicesTitle}>
            <div className="grid gap-14">
              {groupServices(c.services).map((g, gi) => (
                <div key={gi}>
                  {g.category ? (
                    <h3 className="mb-6 flex items-center gap-4 text-2xl font-light uppercase tracking-[0.12em] sm:text-3xl" style={{ color: C.goldText }}>
                      {g.category}
                      <span aria-hidden className="h-px flex-1" style={{ background: "linear-gradient(90deg, #d9b56a, transparent)" }} />
                    </h3>
                  ) : null}
                  <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {g.items.map((s, i) => (
                      <li key={i} className="flex flex-col gap-4 rounded-3xl border p-6 shadow-[0_1px_2px_rgba(74,54,50,0.04),0_10px_28px_-14px_rgba(184,88,98,0.25)]" style={{ background: C.surface, borderColor: C.border }}>
                        <p className="self-start rounded-2xl px-4 py-2 text-lg leading-snug font-medium" style={{ background: C.blush, color: C.fg }}>{s.name}</p>
                        {s.description ? <p className="text-[0.9375rem] leading-relaxed" style={{ color: C.muted }}>{s.description}</p> : null}
                        {s.price ? (
                          <p className="mt-auto self-end rounded-2xl border bg-white px-4 py-1.5 text-2xl font-bold tabular-nums shadow-sm" style={{ borderColor: C.border, color: C.goldText }}>{s.price}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        {site.programs.length > 0 ? (
          <Section id={SECTION_IDS.loyalty} eyebrow={th.loyaltyEyebrow} heading={l.loyaltyTitle} tone="blush">
            <Sparkle className="pointer-events-none absolute -top-6 right-4 size-8 opacity-80" />
            <p className="-mt-4 mb-8 max-w-2xl text-lg" style={{ color: C.fg }}>{l.loyaltyDescription}</p>
            <ul className={`grid gap-5 ${site.programs.length > 1 ? "md:grid-cols-2" : "max-w-xl"}`}>
              {site.programs.map((p) => (
                <li key={p.id} className="flex flex-col gap-5 rounded-3xl bg-white/90 p-7 shadow-[0_12px_30px_-16px_rgba(138,100,32,0.35)]">
                  <div>
                    <h3 className={`${serifCls} text-2xl font-medium`}>{p.name}</h3>
                    <p className="mt-2 leading-relaxed" style={{ color: C.muted }}>{rewardText(p)}</p>
                  </div>
                  <StampRow count={p.stampsRequired} color={C.goldText} empty={C.blushStrong} />
                  <div><SolidLink href={p.joinUrl} color={C.rose} className="rounded-full">{l.loyaltyCta}</SolidLink></div>
                </li>
              ))}
            </ul>
            <p className="mt-6"><a href={site.myCardsUrl} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" style={{ color: C.fg }}>{l.myCards}</a></p>
          </Section>
        ) : null}

        {site.booking ? (
          <Section id={SECTION_IDS.booking} eyebrow={th.bookingEyebrow} heading={th.bookingTitle}>
            <div className="grid gap-10 lg:grid-cols-[1fr_1.2fr] lg:items-start">
              <ol className="grid gap-5">
                {l.bookingSteps.map((step, i) => (
                  <li key={i} className="flex items-center gap-4 text-lg">
                    <span className={`${serifCls} grid size-11 shrink-0 place-items-center rounded-full border-[1.5px] text-xl font-medium`} style={{ borderColor: "#d9b56a", color: C.goldText }}>{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
              <BookingWidget site={site} accent={C.rose} className="rounded-3xl" />
            </div>
          </Section>
        ) : null}

        {hasContact(site) ? (
          <Section id={SECTION_IDS.contact} eyebrow={th.contactEyebrow} heading={l.contactTitle} tone="white">
            {whatsapp ? (
              <div className="mb-10 flex flex-col items-start gap-2">
                <p className="text-lg" style={{ color: C.fg }}>{th.whatsappCta}</p>
                <SolidLink href={whatsapp.href} external color={C.rose} className="min-h-14 rounded-2xl px-7 text-2xl font-bold tabular-nums tracking-wide [&_svg]:size-7">
                  <MessageCircle aria-hidden /> {whatsapp.label}
                </SolidLink>
              </div>
            ) : null}
            <div className="grid gap-8 md:grid-cols-2">
              <ul className="grid content-start gap-3 text-lg">
                {b.address ? <ContactRow icon={<MapPin className="size-5" />}>{b.address}</ContactRow> : null}
                {b.phone ? <ContactRow href={telHref(b.phone)} icon={<Phone className="size-5" />}>{b.phone}</ContactRow> : null}
                {c.mapUrl ? <ContactRow href={c.mapUrl} icon={<Navigation className="size-5" />}>{l.map}</ContactRow> : null}
                {c.instagram ? <ContactRow href={`https://www.instagram.com/${c.instagram}`} icon={<AtSign className="size-5" />}>{c.instagram}</ContactRow> : null}
                {c.facebook ? <ContactRow href={c.facebook} icon={<ExternalLink className="size-5" />}>Facebook</ContactRow> : null}
              </ul>
              {c.hours ? (
                <div className="rounded-3xl p-7" style={{ background: C.blush }}>
                  <h3 className={`${serifCls} mb-3 flex items-center gap-2 text-2xl font-medium`}><Clock aria-hidden className="size-5" style={{ color: C.rose }} />{l.hoursTitle}</h3>
                  <p className="whitespace-pre-line text-lg leading-relaxed" style={{ color: C.fg }}>{c.hours}</p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}
      </main>

      <footer className="px-5 py-10 text-center text-sm" style={{ color: C.muted }}>
        <Gold as="p" className={`${serifCls} mb-1 text-xl font-medium`}>{b.name}</Gold>
        <p>© {new Date().getFullYear()} · {l.poweredBy}</p>
      </footer>
    </div>
  );
}
