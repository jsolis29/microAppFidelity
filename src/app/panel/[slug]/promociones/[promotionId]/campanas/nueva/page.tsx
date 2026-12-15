import { requireBusiness } from "@/server/web/session";
import { ComposerPage } from "../composer-page";

export const metadata = { title: "Nueva campaña" };

/** Nueva campaña de una promoción (INC-10): compositor con segmento, mensaje y vista previa. */
export default async function NewCampaignPage({ params }: PageProps<"/panel/[slug]/promociones/[promotionId]/campanas/nueva">) {
  const { slug, promotionId } = await params;
  const b = await requireBusiness(slug);
  return <ComposerPage slug={slug} actor={b.actor} businessId={b.businessId} promotionId={promotionId} campaignId={null} />;
}
