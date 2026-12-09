import { BusinessForm } from "@/components/business/business-form";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { requireSuperAdmin } from "@/server/web/session";
import { createBusinessAction } from "../../actions";

export const metadata = { title: "Crear negocio" };

export default async function NewBusinessPage() {
  await requireSuperAdmin();
  const { general } = await getPlatformSettings();
  return (
    <div className="max-w-3xl">
      <PageHeader title="Crear negocio" description="El propietario recibirá una invitación por correo para activar su acceso." />
      <Card>
        <CardContent className="pt-5">
          <BusinessForm
            action={createBusinessAction}
            showSlug
            showOwner
            submitLabel="Crear negocio"
            defaults={{ country: general.defaultCountry, timezone: general.defaultTimezone, currency: general.defaultCurrency }}
            redirectTo={(id: string) => `/admin/negocios/${id}`}
          />
        </CardContent>
      </Card>
    </div>
  );
}
