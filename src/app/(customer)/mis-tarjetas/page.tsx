import Link from "next/link";
import { redirect } from "next/navigation";
import { StampCard } from "@/components/cards/stamp-card";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { t } from "@/i18n";
import { listMyCards } from "@/server/modules/cards/service";
import { listMyWhatsAppConsents } from "@/server/modules/messaging/consent";
import { publicFileUrl } from "@/server/storage";
import { getCustomerActor } from "@/server/web/session";
import { customerLogoutAction } from "../actions";
import { WhatsAppConsents } from "./whatsapp-consents";

export const metadata = { title: "Mis tarjetas" };

export default async function MyCardsPage() {
  const customer = await getCustomerActor();
  if (!customer) redirect("/mis-tarjetas/acceso");
  const [cards, consents] = await Promise.all([listMyCards(customer), listMyWhatsAppConsents(customer)]);

  return (
    <>
      <BackLink href="/">{t.nav.backHome}</BackLink>
      <h1 className="type-display mb-5 text-[2.125rem]">Mis tarjetas</h1>
      {cards.length === 0 ? (
        <EmptyState title="Aún no tienes tarjetas" description="Escanea el código QR de un negocio participante para obtener la primera." />
      ) : (
        <ul className="grid gap-4">
          {cards.map((c) => (
            <li key={c.id} className="min-w-0">
              <Link href={`/mis-tarjetas/${c.id}`} className="block rounded-[14px] focus-visible:outline-offset-4">
                <StampCard
                  businessName={c.business.name}
                  programName={c.program.name}
                  logoUrl={publicFileUrl(c.business.logoKey)}
                  primaryColor={c.business.primaryColor}
                  secondaryColor={c.business.secondaryColor}
                  stampIcon={c.program.stampIcon}
                  stampCount={c.stampCount}
                  stampsRequired={c.program.stampsRequired}
                  rewardDescription={c.program.rewardDescription}
                  rewardAvailable={c.rewards.length > 0}
                  statusLabel={c.status !== "ACTIVE" ? t.enums.cardStatus[c.status] : undefined}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <WhatsAppConsents items={consents} />
      <form action={customerLogoutAction} className="mt-8 text-center">
        <Button variant="link" className="text-muted-foreground">
          Cerrar sesión en este dispositivo
        </Button>
      </form>
    </>
  );
}
