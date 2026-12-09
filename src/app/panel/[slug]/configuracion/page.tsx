import { redirect } from "next/navigation";
import { BusinessForm } from "@/components/business/business-form";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { can } from "@/server/auth/rbac";
import { getBusinessProfile } from "@/server/modules/businesses/service";
import { publicFileUrl } from "@/server/storage";
import { requireBusiness } from "@/server/web/session";
import { updateBusinessAction, updateSettingsAction, uploadBusinessImageAction } from "../actions";
import { ImageUpload } from "./image-upload";

export const metadata = { title: "Configuración" };

export default async function SettingsPage({ params }: PageProps<"/panel/[slug]/configuracion">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "business:update", b.businessId)) redirect(`/panel/${slug}`);
  const business = await getBusinessProfile(b.actor, b.businessId);

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title="Configuración del negocio" />
      <Card>
        <CardHeader>
          <CardTitle>Marca</CardTitle>
          <CardDescription>El logo aparece en la página pública y en las tarjetas. El icono (cuadrado) se usa en los pases de Wallet.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-sm font-medium">Logo</p>
            <ImageUpload action={uploadBusinessImageAction.bind(null, slug, "logo")} currentUrl={publicFileUrl(business.logoKey)} label="Subir logo" />
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Icono</p>
            <ImageUpload action={uploadBusinessImageAction.bind(null, slug, "icon")} currentUrl={publicFileUrl(business.iconKey)} label="Subir icono" square />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Información del negocio</CardTitle>
        </CardHeader>
        <CardContent>
          <BusinessForm action={updateBusinessAction.bind(null, slug)} defaults={business} showSlug={b.role === "SUPER_ADMIN"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Seguridad de los sellos</CardTitle>
          <CardDescription>Evita sellos repetidos por error o abuso: tiempo mínimo entre dos sellos a la misma tarjeta.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateSettingsAction.bind(null, slug)} successMessage="Configuración guardada" className="sm:grid-cols-[1fr_auto] sm:items-end">
            <TextField
              label="Segundos entre sellos"
              name="stampCooldownSeconds"
              type="number"
              min={0}
              max={86400}
              defaultValue={business.settings?.stampCooldownSeconds ?? 60}
              hint="0 = sin restricción. 3600 = una hora."
            />
            <SubmitButton>Guardar</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
