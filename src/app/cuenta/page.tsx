import Link from "next/link";
import { logoutAction, logoutEverywhereAction } from "@/app/(auth)/actions";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { t } from "@/i18n";
import { requireStaff } from "@/server/web/session";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Mi cuenta" };

export default async function AccountPage() {
  const actor = await requireStaff();
  return (
    <div className="mx-auto grid max-w-lg gap-6 px-4 py-8">
      <Logo href="/panel" />
      <Card>
        <CardHeader>
          <CardTitle>{actor.name}</CardTitle>
          <CardDescription><Email value={actor.email} />{actor.platformRole === "SUPER_ADMIN" ? " · Super admin" : ""}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm">
          {actor.memberships.map((m) => (
            <Link key={m.businessId} href={`/panel/${m.businessSlug}`} className="flex justify-between rounded-md border px-3 py-2 hover:bg-muted">
              <span>{m.businessName}</span>
              <span className="text-muted-foreground">{t.enums.role[m.role]}</span>
            </Link>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Sesiones</CardTitle>
          <CardDescription>Si perdiste un dispositivo, cierra la sesión en todos. Para cambiar tu contraseña usa “Recuperar acceso”.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <form action={logoutAction}><Button variant="outline">Cerrar sesión</Button></form>
          <form action={logoutEverywhereAction}><Button variant="danger">Cerrar sesión en todos los dispositivos</Button></form>
          <Button asChild variant="ghost"><Link href="/recuperar">Cambiar contraseña</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}
