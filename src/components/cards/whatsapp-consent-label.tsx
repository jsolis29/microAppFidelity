import Link from "next/link";
import { t } from "@/i18n";

/** Texto versionado del consentimiento WhatsApp (es.consent.whatsappText + enlace a la política). Igual en el alta y en "Mis tarjetas". */
export function WhatsAppConsentLabel({ businessName, phone }: { businessName: string; phone: string }) {
  const c = t.consent;
  return (
    <>
      {c.whatsappText.replace("{negocio}", businessName).replace("{telefono}", phone.trim() || c.whatsappPhoneFallback)}{" "}
      <Link href="/legal/privacidad" className="underline" target="_blank">
        {c.whatsappPrivacyLink}
      </Link>
      .
    </>
  );
}
