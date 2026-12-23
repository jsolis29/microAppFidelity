"use client";

import { toast } from "sonner";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { renameCustomerAction } from "../../actions";

/** "Editar nombre" en la ficha del cliente (OWNER y MANAGER). Quien la usa remonta el formulario con key al cambiar el nombre. */
export function EditCustomerName({ slug, profileId, name }: { slug: string; profileId: string; name: string }) {
  const s = t.customerName;
  return (
    <details className="rounded-md border border-border px-3 open:pb-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">{s.edit}</summary>
      <ActionForm<{ changed: boolean }>
        action={renameCustomerAction.bind(null, slug, profileId)}
        onSuccess={(d) => (d.changed ? toast.success(s.saved) : toast.info(s.unchanged))}
        className="mt-1 sm:grid-cols-[1fr_auto] sm:items-end"
      >
        <TextField label={s.label} name="name" defaultValue={name} hint={s.hint} autoComplete="off" minLength={2} maxLength={100} required />
        <SubmitButton variant="outline">{s.save}</SubmitButton>
      </ActionForm>
    </details>
  );
}
