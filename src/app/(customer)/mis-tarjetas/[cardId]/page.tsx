import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { ArrowLeft } from "lucide-react";
import { StampCard } from "@/components/cards/stamp-card";
import { Alert } from "@/components/ui/misc";
import { formatDate, formatDateTime, t } from "@/i18n";
import { AppError } from "@/server/lib/errors";
import { getMyCard } from "@/server/modules/cards/service";
import { publicFileUrl } from "@/server/storage";
import { walletAvailability } from "@/server/wallet/availability";
import { getCustomerActor } from "@/server/web/session";

export const metadata = { title: "Mi tarjeta" };

export default async function MyCardPage({ params, searchParams }: PageProps<"/mis-tarjetas/[cardId]">) {
  const customer = await getCustomerActor();
  if (!customer) redirect("/mis-tarjetas/acceso");
  const { cardId } = await params;
  const isNew = (await searchParams).nueva === "1";
  const card = await getMyCard(customer, cardId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  // El QR contiene solo el código opaco de la tarjeta: identifica, no autoriza.
  const qr = await QRCode.toDataURL(card.publicCode, { margin: 1, width: 320, errorCorrectionLevel: "M" });
  const wallets = walletAvailability();
  const reward = card.rewards[0];

  return (
    <>
      <Link href="/mis-tarjetas" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" /> Mis tarjetas
      </Link>
      {isNew ? <Alert tone="success" className="mb-4">¡Listo, {card.profile.displayName}! Tu tarjeta está activa. Muestra el código en caja para sumar sellos.</Alert> : null}
      <StampCard
        businessName={card.business.name}
        programName={card.program.name}
        logoUrl={publicFileUrl(card.business.logoKey)}
        primaryColor={card.business.primaryColor}
        secondaryColor={card.business.secondaryColor}
        stampIcon={card.program.stampIcon}
        stampCount={card.stampCount}
        stampsRequired={card.program.stampsRequired}
        rewardDescription={card.program.rewardDescription}
        rewardAvailable={Boolean(reward)}
        statusLabel={card.status !== "ACTIVE" ? t.enums.cardStatus[card.status] : undefined}
      />

      {reward ? (
        <Alert tone="success" className="mt-4">
          <strong>Recompensa disponible:</strong> {reward.description}. Muestra tu código en caja para canjearla.
          {reward.expiresAt ? <> Vence el {formatDate(reward.expiresAt)}.</> : null}
        </Alert>
      ) : null}

      {card.status === "ACTIVE" ? (
        <section className="mt-6 rounded-2xl border bg-white p-5 text-center shadow-xs">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Código QR de tu tarjeta" className="mx-auto size-56" />
          <p className="mt-2 font-mono text-sm tracking-widest text-muted-foreground">
            {card.publicCode.match(/.{1,5}/g)?.join(" ")}
          </p>
          <div className="mt-4 grid gap-2">
            {wallets.apple ? (
              <a href={`/api/wallet/apple/pass/${card.id}`} className="inline-flex h-12 items-center justify-center rounded-lg bg-black px-4 font-medium text-white">
                 Agregar a Apple Wallet
              </a>
            ) : null}
            {wallets.google ? (
              <a href={`/api/wallet/google/save/${card.id}`} className="inline-flex h-12 items-center justify-center rounded-lg bg-zinc-900 px-4 font-medium text-white">
                Guardar en Google Wallet
              </a>
            ) : null}
            {!wallets.apple && !wallets.google ? (
              <p className="text-xs text-muted-foreground">Guarda esta página en tu pantalla de inicio para tenerla siempre a mano.</p>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-muted-foreground">Historial</h2>
        <ul className="divide-y rounded-xl border bg-white text-sm">
          {card.redeemedRewards.map((r) => (
            <li key={r.id} className="flex justify-between px-4 py-3">
              <span>🎁 Canjeaste: {r.description}</span>
              <span className="text-muted-foreground">{formatDate(r.redeemedAt)}</span>
            </li>
          ))}
          {card.stampTransactions.map((tx) => (
            <li key={tx.id} className="flex justify-between px-4 py-3">
              <span>
                {t.enums.txType[tx.type]} {tx.delta > 0 ? `+${tx.delta}` : tx.delta}
              </span>
              <span className="text-muted-foreground">{formatDateTime(tx.createdAt)}</span>
            </li>
          ))}
          {card.stampTransactions.length === 0 && card.redeemedRewards.length === 0 ? (
            <li className="px-4 py-3 text-muted-foreground">Todavía no hay movimientos.</li>
          ) : null}
        </ul>
      </section>
      {card.program.terms ? (
        <details className="mt-6 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Condiciones del programa</summary>
          <p className="mt-2 whitespace-pre-line">{card.program.terms}</p>
        </details>
      ) : null}
    </>
  );
}
