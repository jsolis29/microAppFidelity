import { PublicBooking } from "@/app/(public)/agendar/[token]/public-booking";
import { Alert } from "@/components/ui/misc";
import { formatMoney, t } from "@/i18n";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { Section } from "./shared";

/** Agendar dentro de la landing, con el mismo flujo y reglas que el enlace para agendar del negocio. */
export function Booking({ site }: Pick<LandingProps, "site">) {
  const bk = site.booking;
  if (!bk) return null;
  return (
    <Section id={SECTION_IDS.booking} title={t.website.landing.bookingTitle} muted>
      <div className="max-w-xl rounded-lg border border-border bg-background p-5">
        {bk.services.length === 0 || bk.professionals.length === 0 ? (
          <Alert tone="warning">{t.publicBooking.notReady}</Alert>
        ) : (
          <PublicBooking
            token={bk.token}
            accent={site.business.primaryColor}
            services={bk.services.map((s) => ({ id: s.id, label: `${s.name} · ${s.durationMinutes} ${t.barbershop.minutes} · ${formatMoney(s.priceCents, bk.currency)}` }))}
            professionals={bk.professionals}
            timezone={bk.timezone}
            minDate={bk.today}
            maxDate={bk.maxDate}
          />
        )}
      </div>
    </Section>
  );
}
