import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/misc";
import { serviceOptionLabel, t } from "@/i18n";
import { textOn } from "@/lib/color";
import { getPublicBooking } from "@/server/modules/barbershop/public-booking";
import { publicFileUrl } from "@/server/storage";
import { PublicBooking } from "./public-booking";

/** El enlace es secreto: fuera de buscadores y sin enviar la dirección a otros sitios. */
export const metadata: Metadata = { title: "Agendar cita", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Solo muestra el negocio del código. No enlaza a otros negocios ni a un directorio.
 * Misma marca que el sitio web del negocio: color principal en el hero, color secundario de acento,
 * logo en caja clara y tipografía de rótulo (type-display / type-title); sin las secciones de la plantilla.
 */
export default async function PublicBookingPage({ params }: PageProps<"/agendar/[token]">) {
  const { token } = await params;
  const data = await getPublicBooking(token);
  if (!data) notFound();
  const { business: b } = data;
  const logo = publicFileUrl(b.logoKey);
  const fg = textOn(b.primaryColor);

  return (
    <div className="min-h-dvh bg-background">
      <header className="px-5" style={{ background: b.primaryColor, color: fg }}>
        <div className="mx-auto grid max-w-xl gap-5 pt-10 pb-12 sm:pt-12 sm:pb-16">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={`Logo de ${b.name}`} className="size-20 rounded-xl bg-surface object-contain p-2" />
          ) : null}
          <div className="min-w-0">
            <h1 className="type-display max-w-2xl break-words text-[2.5rem] leading-tight sm:text-[3rem]">{b.name}</h1>
            <p className="mt-2 text-lg opacity-90">{t.enums.category[b.category]}</p>
          </div>
        </div>
      </header>
      {/* Franja con el color secundario de marca: liga el hero con el contenido, igual que el sitio web. */}
      <div aria-hidden className="h-1.5" style={{ background: b.secondaryColor }} />
      <main className="mx-auto max-w-xl px-5 pt-10 pb-14">
        <h2 className="type-title mb-6 text-[1.75rem] sm:text-[2rem]">{t.publicBooking.title}</h2>
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
          {data.services.length === 0 || data.professionals.length === 0 ? (
            <Alert tone="warning">{t.publicBooking.notReady}</Alert>
          ) : (
            <PublicBooking
              token={token}
              accent={b.primaryColor}
              services={data.services.map((s) => ({ id: s.id, label: serviceOptionLabel(s, data.currency) }))}
              professionals={data.professionals}
              timezone={data.timezone}
              minDate={data.today}
              maxDate={data.maxDate}
            />
          )}
        </div>
        {b.address || b.phone ? (
          <div className="mt-8 grid gap-1 text-sm text-muted-foreground">
            {b.address ? <p>{b.address}</p> : null}
            {b.phone ? <p>{b.phone}</p> : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}
