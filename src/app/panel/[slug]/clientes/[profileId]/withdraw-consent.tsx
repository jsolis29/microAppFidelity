"use client";

import { toast } from "sonner";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { withdrawConsentAction } from "../../actions";

/** "Registrar baja" de WhatsApp (PRO-13): a pedido del cliente, con nota opcional. Cualquier rol del negocio. */
export function WithdrawConsent({ slug, profileId }: { slug: string; profileId: string }) {
  const s = t.consent.staff;
  return (
    <details className="rounded-md border border-border px-3 open:pb-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">{s.withdraw}</summary>
      <p className="mt-2 text-xs text-muted-foreground">{s.withdrawHint}</p>
      <ActionForm<{ changed: boolean }>
        action={withdrawConsentAction.bind(null, slug, profileId)}
        resetOnSuccess
        onSuccess={(d) => (d.changed ? toast.success(s.withdrawn) : toast.info(s.alreadyWithdrawn))}
        className="mt-3 sm:grid-cols-[1fr_auto] sm:items-end"
      >
        <input type="hidden" name="channel" value="WHATSAPP" />
        <TextField label={s.noteLabel} name="note" placeholder={s.notePlaceholder} maxLength={200} />
        <SubmitButton variant="outline">{s.withdraw}</SubmitButton>
      </ActionForm>
    </details>
  );
}
