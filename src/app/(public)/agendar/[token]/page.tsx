import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/misc";
import { formatMoney, t } from "@/i18n";
import { textOn } from "@/lib/color";
import { getPublicBooking } from "@/server/modules/barbershop/public-booking";
import { publicFileUrl } from "@/server/storage";
import { PublicBooking } from "./public-booking";

/** El enlace es secreto: fuera de buscadores y sin enviar la dirección a otros sitios. */
export const metadata: Metadata = { title: "Agendar cita", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Solo muestra el negocio del código. No enlaza a otros negocios ni a un directorio. */
export default async function PublicBookingPage({ params }: PageProps<"/agendar/[token]">) {
  const { token } = await params;
  const data = await getPublicBooking(token);
  if (!data) notFound();
  const { business: b } = data;
  const logo = publicFileUrl(b.logoKey);

  return (
    <div className="min-h-dvh">
      <header style={{ background: b.primaryColor, color: textOn(b.primaryColor) }}>
        <div className="mx-auto flex max-w-md items-center gap-4 px-5 pb-8 pt-10">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={`Logo de ${b.name}`} className="size-16 shrink-0 rounded-lg bg-surface object-contain p-1.5" />
          ) : null}
          <div className="min-w-0">
            <h1 className="type-display break-words text-[2.125rem]">{b.name}</h1>
            <p className="mt-1 text-sm opacity-85">{t.enums.category[b.category]}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-md px-5 pb-12 pt-6">
        <h2 className="type-title mb-4 text-[1.3125rem]">{t.publicBooking.title}</h2>
        <div className="rounded-lg border border-border bg-surface p-5">
          {data.services.length === 0 || data.professionals.length === 0 ? (
            <Alert tone="warning">{t.publicBooking.notReady}</Alert>
          ) : (
            <PublicBooking
              token={token}
              accent={b.primaryColor}
              services={data.services.map((s) => ({ id: s.id, label: `${s.name} · ${s.durationMinutes} ${t.barbershop.minutes} · ${formatMoney(s.priceCents, data.currency)}` }))}
              professionals={data.professionals}
              timezone={data.timezone}
              minDate={data.today}
              maxDate={data.maxDate}
            />
          )}
        </div>
        {b.address || b.phone ? (
          <div className="mt-6 grid gap-1 text-sm text-muted-foreground">
            {b.address ? <p>{b.address}</p> : null}
            {b.phone ? <p>{b.phone}</p> : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}
