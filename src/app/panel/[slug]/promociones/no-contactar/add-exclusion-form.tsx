"use client";

import { toast } from "sonner";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { SelectField, TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { addContactExclusionAction } from "../actions";

const s = t.exclusions;

/** Agregar un número a "no contactar" (PRO-RN-23). Repetir un número ya bloqueado solo avisa. */
export function AddExclusionForm({ slug }: { slug: string }) {
  return (
    <ActionForm<{ changed: boolean }>
      action={addContactExclusionAction.bind(null, slug)}
      resetOnSuccess
      onSuccess={(d) => (d.changed ? toast.success(s.added) : toast.info(s.alreadyExcluded))}
      className="sm:grid-cols-2 sm:items-start"
    >
      <TextField
        label={s.phoneLabel}
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        required
        aria-required
        maxLength={30}
        hint={s.phoneHint}
        className="[&_input]:h-11 [&_input]:text-base sm:[&_input]:text-sm"
      />
      <SelectField
        label={s.reasonLabel}
        name="reason"
        defaultValue="CUSTOMER_REQUEST"
        options={(Object.keys(s.reasons) as (keyof typeof s.reasons)[]).map((r) => ({ value: r, label: s.reasons[r] }))}
        className="[&_select]:h-11 [&_select]:text-base sm:[&_select]:text-sm"
      />
      <div className="sm:col-span-2">
        <SubmitButton size="lg" className="w-full sm:w-auto" pendingText={t.common.saving}>
          {s.add}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
