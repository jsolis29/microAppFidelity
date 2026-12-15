import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { StampCard } from "@/components/cards/stamp-card";
import { Button } from "@/components/ui/button";

// Es una secuencia real (del QR al canje), por eso va numerada.
const steps = [
  { title: "Pon tu QR en el mostrador", body: "Lo imprimes desde tu panel, uno por cada programa de sellos." },
  { title: "El cliente escanea y recibe su tarjeta", body: "Escribe su nombre y correo, y listo. No descarga apps ni crea contraseñas." },
  { title: "Tu equipo sella desde la caja", body: "Escanea el código del cliente y toca “Agregar sello”. Un doble toque no suma dos sellos." },
  { title: "El cliente canjea su recompensa", body: "Al completar la tarjeta, la recompensa queda lista para entregar en su próxima visita." },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1">
          <Button asChild variant="ghost">
            <Link href="/mis-tarjetas">Mis tarjetas</Link>
          </Button>
          <Button asChild>
            <Link href="/entrar">Entrar</Link>
          </Button>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-8 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pt-16">
          <div>
            <h1 className="type-display text-[2.625rem] sm:text-6xl lg:text-[4.25rem]">Tarjetas de sellos que no se pierden</h1>
            <p className="mt-6 max-w-[34rem] text-lg leading-relaxed text-muted-foreground">
              “Compra 9 cafés y el décimo es gratis”, ahora en el teléfono de tus clientes. Para cafeterías, barberías,
              panaderías y cualquier negocio de mostrador.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg">
                <Link href="/entrar">Entrar al panel</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link href="/mis-tarjetas">Ver mis tarjetas</Link>
              </Button>
            </div>
          </div>

          <figure className="mx-auto w-full max-w-[25rem] lg:mr-0">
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
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <h2 id="como-funciona" className="type-display text-[2rem] sm:text-[2.75rem]">Así funciona</h2>
            <ol className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((s, i) => (
                <li key={s.title} className="border-t border-border pt-4">
                  <span className="type-display block text-5xl text-brass" aria-hidden>
                    {i + 1}
                  </span>
                  <h3 className="type-title mt-3 text-xl">{s.title}</h3>
                  <p className="mt-2 text-[0.95rem] leading-relaxed text-muted-foreground">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-5 py-6 text-sm text-muted-foreground sm:px-8">
        <span>© {new Date().getFullYear()} SelloClub</span>
        <Link href="/legal/terminos" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline">Términos</Link>
        <Link href="/legal/privacidad" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline">Privacidad</Link>
      </footer>
    </div>
  );
}
