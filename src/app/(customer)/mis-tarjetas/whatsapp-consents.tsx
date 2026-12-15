"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { CheckboxField, TextField } from "@/components/ui/form-fields";
import { WhatsAppConsentLabel } from "@/components/cards/whatsapp-consent-label";
import { t } from "@/i18n";
import { formatPhone } from "@/server/modules/messaging/phone";
import { grantWhatsAppAction, withdrawWhatsAppAction } from "../actions";

export interface WhatsAppConsentItem {
  profileId: string;
  businessName: string;
  status: "GRANTED" | "WITHDRAWN" | "NONE";
  phone: string | null;
  contactable: boolean;
  phoneChanged: boolean;
}

const fill = (s: string, negocio: string, telefono = "") => s.replace("{negocio}", negocio).replace("{telefono}", telefono);

/** Estado del consentimiento WhatsApp por negocio: retirar es un toque y tiene efecto inmediato (CA-PRO-12). */
export function WhatsAppConsents({ items }: { items: WhatsAppConsentItem[] }) {
  if (items.length === 0) return null;
  const c = t.consent;
  return (
    <section className="mt-8 rounded-lg border border-border bg-surface p-4" aria-labelledby="wa-consents">
      <h2 id="wa-consents" className="type-title text-xl">{c.portal.title}</h2>
      <ul className="mt-3 grid gap-4">
        {items.map((it) => (
          <li key={it.profileId} className="grid gap-2 border-t border-divider pt-3 first:border-t-0 first:pt-0">
            {it.contactable ? (
              <>
                <p className="text-sm">{fill(c.portal.granted, it.businessName, it.phone ? formatPhone(it.phone) : "")}</p>
                <ActionForm action={withdrawWhatsAppAction.bind(null, it.profileId)} successMessage={c.portal.withdrawn}>
                  <SubmitButton variant="outline">{c.portal.withdraw}</SubmitButton>
                </ActionForm>
              </>
            ) : (
              <>
                <p className="text-sm">{fill(c.portal.none, it.businessName)}</p>
                {it.phoneChanged ? <p className="text-xs text-muted-foreground">{c.portal.phoneChanged}</p> : null}
                <details className="rounded-md border border-border px-3 open:pb-3">
                  <summary className="cursor-pointer py-3 text-sm font-medium">{c.portal.grant}</summary>
                  <ActionForm action={grantWhatsAppAction.bind(null, it.profileId)} successMessage={c.portal.grantedOk}>
                    <TextField label={c.portal.phoneLabel} name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={it.phone ?? ""} required />
                    <CheckboxField name="accept" label={<WhatsAppConsentLabel businessName={it.businessName} phone="" />} />
                    <SubmitButton>{c.portal.grant}</SubmitButton>
                  </ActionForm>
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
