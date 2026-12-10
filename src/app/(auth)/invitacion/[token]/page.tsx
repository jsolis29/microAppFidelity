import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { getInvitationPreview } from "@/server/modules/auth/service";
import { AcceptInvitationForm } from "./accept-form";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Invitación" };

export default async function InvitationPage({ params }: PageProps<"/invitacion/[token]">) {
  const { token } = await params;
  const inv = await getInvitationPreview(token);
  if (!inv) {
    return <Alert tone="warning">Esta invitación no es válida, ya fue usada o venció. Pide una nueva al administrador del negocio.</Alert>;
  }
  return (
    <>
      <h1 className="type-display text-3xl">Únete a {inv.businessName}</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">
        Rol: <strong>{t.enums.role[inv.role]}</strong> · <Email value={inv.email} />
      </p>
      <AcceptInvitationForm token={token} accountExists={inv.accountExists} />
    </>
  );
}
