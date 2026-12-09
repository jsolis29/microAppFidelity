import QRCode from "qrcode";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { env } from "@/server/env";
import { listPublicPrograms } from "@/server/modules/programs/service";
import { requireBusiness } from "@/server/web/session";
import { PrintButton } from "./print-button";

export const metadata = { title: "QR de registro" };

export default async function RegistrationQrPage({ params }: PageProps<"/panel/[slug]/qr">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const programs = await listPublicPrograms(b.businessId);
  const base = env().APP_URL;
  const items = await Promise.all(
    programs.map(async (p) => {
      const url = `${base}/n/${slug}/p/${p.id}`;
      return { ...p, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 600, errorCorrectionLevel: "M" }) };
    }),
  );

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="QR de registro" description="Imprímelo y colócalo en caja: tus clientes lo escanean para obtener su tarjeta." actions={items.length ? <PrintButton /> : null} />
      </div>
      {items.length === 0 ? (
        <EmptyState title="No hay programas activos" description="Activa un programa para generar su código QR." />
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          {items.map((p) => (
            <Card key={p.id} className="break-inside-avoid print:border-2 print:shadow-none">
              <CardContent className="pt-6 text-center">
                <p className="text-sm uppercase tracking-widest text-muted-foreground">{b.businessName}</p>
                <h2 className="mt-1 text-2xl font-semibold">{p.stampIcon} {p.name}</h2>
                <p className="mt-1 text-muted-foreground">Junta {p.stampsRequired} sellos: {p.rewardDescription}</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.qr} alt={`QR para unirse a ${p.name}`} className="mx-auto mt-4 w-64" />
                <p className="mt-3 font-medium">Escanea y obtén tu tarjeta digital</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{p.url}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
