import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { ArrowLeft } from "lucide-react";
import { AddToWallet } from "@/components/cards/add-to-wallet";
import { StampCard } from "@/components/cards/stamp-card";
import { Alert, GroupedList } from "@/components/ui/misc";
import { formatDate, formatDateTime, t } from "@/i18n";
import { detectPlatform } from "@/lib/wallet-platform";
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
  const platform = detectPlatform((await headers()).get("user-agent"));
  const hasWallet = wallets.apple || wallets.google;
  const reward = card.rewards[0];

  return (
    <>
      <Link href="/mis-tarjetas" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
        <ArrowLeft className="size-4" /> Mis tarjetas
      </Link>
      {isNew ? (
        <Alert tone="success" className="mb-4">
          ¡Listo, {card.profile.displayName}! Tu tarjeta está activa.
          {hasWallet ? " Agrégala al wallet de tu celular para tenerla siempre a mano." : " Muestra el código en caja para sumar sellos."}
          {hasWallet && card.status === "ACTIVE" ? <AddToWallet cardId={card.id} platform={platform} available={wallets} className="mt-3" /> : null}
        </Alert>
      ) : null}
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
        <section className="mt-6 rounded-lg border border-border bg-surface p-5 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Código QR de tu tarjeta" className="mx-auto size-56" />
          <p data-testid="card-code" className="mt-2 text-sm font-semibold tracking-[0.12em] text-muted-foreground">
            {card.publicCode.match(/.{1,5}/g)?.join(" ")}
          </p>
          {/* Recién creada, el botón ya está arriba, en el mensaje de bienvenida. */}
          {isNew && hasWallet ? null : <AddToWallet cardId={card.id} platform={platform} available={wallets} className="mt-4" />}
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="type-title mb-3 text-xl">Historial</h2>
        <GroupedList className="text-sm">
          {card.redeemedRewards.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 px-4 py-3">
              <span>🎁 Canjeaste: {r.description}</span>
              <span className="shrink-0 text-muted-foreground">{formatDate(r.redeemedAt)}</span>
            </li>
          ))}
          {card.stampTransactions.map((tx) => (
            <li key={tx.id} className="flex justify-between gap-3 px-4 py-3">
              <span>
                {t.enums.txType[tx.type]} {tx.delta > 0 ? `+${tx.delta}` : tx.delta}
              </span>
              <span className="shrink-0 text-muted-foreground">{formatDateTime(tx.createdAt)}</span>
            </li>
          ))}
          {card.stampTransactions.length === 0 && card.redeemedRewards.length === 0 ? (
            <li className="px-4 py-3 text-muted-foreground">Todavía no hay movimientos.</li>
          ) : null}
        </GroupedList>
      </section>
      {card.program.terms ? (
        <details className="mt-6 text-xs text-muted-foreground">
          <summary className="cursor-pointer py-3">Condiciones del programa</summary>
          <p className="whitespace-pre-line">{card.program.terms}</p>
        </details>
      ) : null}
    </>
  );
}
