import Link from "next/link";
import { BellRing, CalendarDays, Link2, Stamp } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { StampCard } from "@/components/cards/stamp-card";
import { StartTrial } from "@/components/marketing/start-trial";
import { Button } from "@/components/ui/button";
import { headers } from "next/headers";
import { getPlatformSettings } from "@/server/modules/platform/service";

// La home hereda título y descripción del layout raíz; aquí solo fija su canonical (y la URL de Open Graph).
export const metadata = {
  alternates: { canonical: "/" },
  openGraph: { url: "/" },
};

// Es una secuencia real (del QR al canje), por eso va numerada.
const steps = [
  { title: "Pon tu QR en el mostrador", body: "Lo imprimes desde tu panel, uno por cada programa de sellos." },
  { title: "El cliente escanea y recibe su tarjeta", body: "Escribe su nombre y correo, y listo. No descarga apps ni crea contraseñas." },
  { title: "Tu equipo sella desde la caja", body: "Escanea el código del cliente y toca “Agregar sello”. Un doble toque no suma dos sellos." },
  { title: "El cliente canjea su recompensa", body: "Al completar la tarjeta, la recompensa queda lista para entregar en su próxima visita." },
];

// Lo que hace hoy la agenda (sin promesas: el recordatorio lo envía el equipo desde su WhatsApp).
const agendaFeatures = [
  { icon: Link2, title: "Tus clientes reservan solos", body: "Compartes un enlace: eligen servicio, profesional y hora libre, sin crear cuenta." },
  { icon: CalendarDays, title: "Agenda por semana o por día", body: "Citas y visitas sin cita de todo el equipo, con su servicio y profesional." },
  { icon: BellRing, title: "Recordatorios por WhatsApp", body: "Con un toque desde la agenda, el mensaje sale ya escrito con la fecha y la hora." },
  { icon: Stamp, title: "La cita suma a la tarjeta", body: "Al completar la cita, das el sello en la tarjeta de fidelidad del cliente." },
];

// Ejemplo ilustrativo de la agenda del panel (no son datos reales).
const sampleAppointments = [
  { time: "9:00", service: "Corte y barba", customer: "Andrés M.", pro: "Luis", status: "Confirmada", tone: "bg-success-soft text-success" },
  { time: "10:30", service: "Manicure", customer: "Valeria R.", pro: "Sofía", status: "Reservó en línea", tone: "bg-info-soft text-info" },
  { time: "11:15", service: "Corte clásico", customer: "Diego S.", pro: "Luis", status: "Por confirmar", tone: "bg-warning-soft text-warning" },
];

const APP_URL = process.env.APP_URL ?? "http://localhost:3000";

export default async function Landing() {
  const { general, subscription } = await getPlatformSettings();
  const salesWhatsApp = general.salesWhatsApp;
  const trialDays = subscription.defaultTrialDays;
  // El nonce de la CSP (lo fija src/proxy.ts): permite este <script> de datos estructurados sin abrir la política.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${APP_URL}/#organization`,
        name: "MiClubCR",
        url: APP_URL,
        logo: `${APP_URL}/icon.svg`,
        description: "Tarjetas de sellos digitales y agenda de citas en línea para negocios locales en Costa Rica.",
      },
      {
        "@type": "WebSite",
        "@id": `${APP_URL}/#website`,
        url: APP_URL,
        name: "MiClubCR",
        inLanguage: "es-CR",
        publisher: { "@id": `${APP_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        name: "MiClubCR",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        inLanguage: "es-CR",
        description:
          "Programa de fidelización con tarjetas de sellos digitales y agenda de citas en línea para negocios locales, compatible con Apple Wallet y Google Wallet.",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "CRC",
          description: `Prueba gratis de ${trialDays} días`,
        },
      },
    ],
  };
  return (
    <div className="min-h-dvh bg-background">
      <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1">
          {/* En móvil solo el CTA principal (logo + prueba caben bien); los enlaces secundarios están en el hero. */}
          <div className="hidden items-center gap-1 sm:flex">
            <Button asChild variant="ghost">
              <Link href="/mis-tarjetas">Mis tarjetas</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/entrar">Entrar</Link>
            </Button>
          </div>
          <StartTrial salesWhatsApp={salesWhatsApp} trialDays={trialDays} />
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-8 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pb-12 lg:pt-6">
          <div>
            <h1 className="type-display text-[2.625rem] sm:text-6xl lg:text-[3.75rem]">Tarjetas de sellos que no se pierden</h1>
            <p className="mt-6 max-w-[34rem] text-lg leading-relaxed text-muted-foreground">
              “Compra 9 cafés y el décimo es gratis”, ahora en el teléfono de tus clientes. Y si trabajas con citas, tu
              agenda en línea también. Para cafeterías, barberías, salones, spas y cualquier negocio local.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <StartTrial salesWhatsApp={salesWhatsApp} trialDays={trialDays} size="lg" />
              <Button asChild size="lg" variant="outline">
                <Link href="/entrar">Entrar al panel</Link>
              </Button>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              ¿Ya eres cliente de un negocio?{" "}
              <Link href="/mis-tarjetas" className="font-medium text-foreground underline underline-offset-4 hover:text-brass">Ver mis tarjetas</Link>
            </p>
          </div>

          <figure className="mx-auto w-full max-w-[25rem] lg:mr-0 lg:max-w-[22rem]">
            <StampCard
              businessName="Café La Esquina"
              programName="Café gratis"
              primaryColor="#3b2a20"
              secondaryColor="#f2b544"
              stampIcon="☕"
              stampCount={6}
              stampsRequired={9}
              rewardDescription="un café de la carta"
              landingIndex={5}
            />
            <figcaption className="mt-3 text-sm text-muted-foreground">Así ve el cliente su tarjeta, con los colores de tu negocio.</figcaption>
          </figure>
        </section>

        <section aria-labelledby="como-funciona" className="border-t bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-10">
            <h2 id="como-funciona" className="type-display text-[2rem] sm:text-[2.75rem]">Así funciona</h2>
            <ol className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:mt-6 lg:grid-cols-4">
              {steps.map((s, i) => (
                <li key={s.title} className="border-t border-border pt-4">
                  <span className="type-display block text-5xl text-brass lg:text-4xl" aria-hidden>
                    {i + 1}
                  </span>
                  <h3 className="type-title mt-3 text-xl lg:mt-2">{s.title}</h3>
                  <p className="mt-2 text-[0.95rem] leading-relaxed text-muted-foreground">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="agenda" className="border-t">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_1.1fr] lg:gap-16 lg:py-12">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wider text-brass">Agenda y citas</p>
              <h2 id="agenda" className="type-display mt-2 text-[2rem] sm:text-[2.75rem]">Tu agenda, en el mismo lugar</h2>
              <p className="mt-4 max-w-[34rem] text-lg leading-relaxed text-muted-foreground">
                Para barberías, salones, spas y cualquier negocio que atiende con cita.
              </p>
              <ul className="mt-8 grid gap-6 sm:grid-cols-2">
                {agendaFeatures.map(({ icon: Icon, title, body }) => (
                  <li key={title} className="flex gap-3">
                    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-brass-soft text-brass">
                      <Icon className="size-5" />
                    </span>
                    <div>
                      <h3 className="type-title text-lg">{title}</h3>
                      <p className="mt-1 text-[0.95rem] leading-relaxed text-muted-foreground">{body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <figure className="mx-auto w-full max-w-[28rem] lg:order-first">
              <div className="overflow-hidden rounded-2xl border bg-surface shadow-sm">
                <div className="flex items-center justify-between border-b px-5 py-4">
                  <span className="type-title text-lg">Hoy</span>
                  <span className="text-sm text-muted-foreground">3 citas</span>
                </div>
                <ul>
                  {sampleAppointments.map((x) => (
                    <li key={x.time} className="flex items-start gap-4 border-b border-divider px-5 py-4 last:border-b-0">
                      <span className="w-12 shrink-0 pt-0.5 font-semibold tabular-nums">{x.time}</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{x.service}</p>
                        <p className="text-sm text-muted-foreground">
                          {x.customer} · con {x.pro}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${x.tone}`}>{x.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <figcaption className="mt-3 text-sm text-muted-foreground">Así ve tu equipo el día en el panel (ejemplo).</figcaption>
            </figure>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-5 py-6 text-sm text-muted-foreground sm:px-8">
        <span>© {new Date().getFullYear()} MiClubCR</span>
        <Link href="/legal/terminos" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline">Términos</Link>
        <Link href="/legal/privacidad" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline">Privacidad</Link>
      </footer>
    </div>
  );
}
