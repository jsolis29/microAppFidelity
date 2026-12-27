import { PageHeader } from "@/components/ui/misc";
import { Alert } from "@/components/ui/misc";
import { can } from "@/server/auth/rbac";
import { listPublicPrograms } from "@/server/modules/programs/service";
import { requireBusiness } from "@/server/web/session";
import { ScanStation } from "./scan-station";

export const metadata = { title: "Escanear" };

export default async function ScanPage({ params }: PageProps<"/panel/[slug]/escanear">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "stamp:create", b.businessId)) {
    return <Alert tone="warning">Tu rol no permite registrar sellos en este negocio.</Alert>;
  }
  // Programas activos: necesarios para buscar o dar de alta al cliente por cédula.
  const programs = (await listPublicPrograms(b.businessId)).map((p) => ({ id: p.id, name: p.name }));
  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Escanear tarjeta" description="Apunta la cámara al QR de la tarjeta del cliente, o busca al cliente por su cédula." />
      <ScanStation slug={slug} canRedeem={can(b.actor, "reward:redeem", b.businessId)} programs={programs} />
    </div>
  );
}
