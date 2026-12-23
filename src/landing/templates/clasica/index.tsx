import type { LandingProps } from "@/landing/types";
import { About } from "./sections/about";
import { Booking } from "./sections/booking";
import { Contact } from "./sections/contact";
import { Footer } from "./sections/footer";
import { Hero } from "./sections/hero";
import { Loyalty } from "./sections/loyalty";
import { Services } from "./sections/services";

/**
 * Plantilla general: hero, sobre nosotros, servicios, tarjeta de fidelidad, agendar y contacto. Cada sección se
 * oculta sola si no tiene contenido. Una plantilla a la medida puede reutilizar estas secciones.
 */
export function ClasicaTemplate({ site, logoUrl }: LandingProps) {
  return (
    <div className="lp-root min-h-dvh bg-background">
      <Hero site={site} logoUrl={logoUrl} />
      <main>
        <About site={site} />
        <Services site={site} />
        <Loyalty site={site} />
        <Booking site={site} />
        <Contact site={site} />
      </main>
      <Footer site={site} />
    </div>
  );
}
