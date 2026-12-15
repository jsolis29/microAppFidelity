import { requireBusiness } from "@/server/web/session";
import { ComposerPage } from "../composer-page";

export const metadata = { title: "Campaña" };

/** Edición de un borrador de campaña (INC-10). */
export default async function CampaignPage({ params }: PageProps<"/panel/[slug]/promociones/[promotionId]/campanas/[campaignId]">) {
  const { slug, promotionId, campaignId } = await params;
  const b = await requireBusiness(slug);
  return <ComposerPage slug={slug} actor={b.actor} businessId={b.businessId} promotionId={promotionId} campaignId={campaignId} />;
}
