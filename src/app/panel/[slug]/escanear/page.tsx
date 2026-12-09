import { PageHeader } from "@/components/ui/misc";
import { Alert } from "@/components/ui/misc";
import { can } from "@/server/auth/rbac";
import { requireBusiness } from "@/server/web/session";
import { ScanStation } from "./scan-station";

export const metadata = { title: "Escanear" };

export default async function ScanPage({ params }: PageProps<"/panel/[slug]/escanear">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "stamp:create", b.businessId)) {
    return <Alert tone="warning">Tu rol no permite registrar sellos en este negocio.</Alert>;
  }
  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Escanear tarjeta" description="Apunta la cámara al QR de la tarjeta del cliente." />
      <ScanStation slug={slug} canRedeem={can(b.actor, "reward:redeem", b.businessId)} />
    </div>
  );
}
