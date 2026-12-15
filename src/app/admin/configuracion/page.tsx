import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusText } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/misc";
import { getPlatformSettings, integrationStatus } from "@/server/modules/platform/service";
import { requireSuperAdmin } from "@/server/web/session";
import { SettingsForms } from "./settings-forms";

export const metadata = { title: "Configuración global" };

const INTEGRATIONS = [
  { key: "apple", name: "Apple Wallet" },
  { key: "google", name: "Google Wallet" },
  { key: "email", name: "Correo (SMTP)" },
  { key: "cron", name: "Worker / cron" },
] as const;

export default async function PlatformSettingsPage() {
  await requireSuperAdmin();
  const settings = await getPlatformSettings();
  const integ = integrationStatus();
  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title="Configuración global" />
      <Card>
        <CardHeader>
          <CardTitle>Integraciones</CardTitle>
          <CardDescription>Las credenciales se configuran como variables de entorno del servidor (nunca en la base de datos ni en el navegador). Ver docs/WALLETS.md.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-divider text-sm">
            {INTEGRATIONS.map((i) => {
              const st = integ[i.key];
              return (
                <li key={i.key} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-medium">{i.name}</span>
                  {st.configured ? (
                    <StatusText tone="success">Configurado</StatusText>
                  ) : (
                    <StatusText tone="warning" className="font-medium">No configurado · falta {st.missing.join(", ")}</StatusText>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
      <SettingsForms settings={settings} />
      <Card>
        <CardHeader>
          <CardTitle>Planes comerciales</CardTitle>
          <CardDescription>El modelo de datos (tabla <code>plans</code> y <code>businesses.plan_id</code>) está preparado. El cobro y los límites por plan aún no se aplican: ver PROGRESS.md.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
