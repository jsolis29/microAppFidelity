import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { StampCard } from "@/components/cards/stamp-card";
import { Alert } from "@/components/ui/misc";
import { textOn } from "@/lib/color";
import { getPublicCardByCode } from "@/server/modules/cards/service";
import { publicFileUrl } from "@/server/storage";

/** El enlace es permanente pero privado: fuera de buscadores y sin enviar el código a otros sitios. */
export const metadata: Metadata = { title: "Mi tarjeta", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Vista pública de solo lectura de una tarjeta, por su código permanente (`/t/<código>`). El negocio comparte este
 * enlace por WhatsApp y el cliente ve su tarjeta de un clic, sin cuenta ni inicio de sesión. No muestra datos
 * personales: solo la marca del negocio, el programa y el avance de sellos, con el QR para sumar en caja.
 */
export default async function PublicCardPage({ params }: PageProps<"/t/[code]">) {
  const { code } = await params;
  const card = await getPublicCardByCode(code);
  if (!card) notFound();
  const { business: b, program: p } = card;
  const logo = publicFileUrl(b.logoKey);
  const fg = textOn(b.primaryColor);
  // El QR contiene solo el código opaco de la tarjeta: identifica, no autoriza.
  const qr = await QRCode.toDataURL(card.publicCode, { margin: 1, width: 320, errorCorrectionLevel: "M" });

  return (
    <div className="min-h-dvh bg-background">
      <header className="px-5" style={{ background: b.primaryColor, color: fg }}>
        <div className="mx-auto flex max-w-xl items-center gap-4 py-8">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={`Logo de ${b.name}`} className="size-16 shrink-0 rounded-xl bg-surface object-contain p-2" />
          ) : null}
          <h1 className="type-title min-w-0 break-words text-2xl sm:text-[1.75rem]">{b.name}</h1>
        </div>
      </header>
      <div aria-hidden className="h-1.5" style={{ background: b.secondaryColor }} />
      <main className="mx-auto grid max-w-xl gap-6 px-5 pt-8 pb-14">
        <StampCard
          businessName={b.name}
          programName={p.name}
          logoUrl={logo}
          primaryColor={b.primaryColor}
          secondaryColor={b.secondaryColor}
          stampIcon={p.stampIcon}
          stampCount={card.stampCount}
          stampsRequired={p.stampsRequired}
          rewardDescription={p.rewardDescription}
          rewardAvailable={card.rewardAvailable}
        />
        {card.rewardAvailable ? (
          <Alert tone="success">¡Tienes una recompensa disponible! Muéstrala en el local para canjearla.</Alert>
        ) : null}
        <section className="grid justify-items-center gap-3 rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Código de la tarjeta" className="size-48 rounded-lg bg-white p-2" />
          <p className="text-sm text-muted-foreground">Muestra este código en caja para sumar tus sellos.</p>
        </section>
      </main>
    </div>
  );
}
