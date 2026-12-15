"use client";

import * as React from "react";
import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { CheckboxField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { PROMO_FORM_CONTROLS } from "../promotion-ui";

const s = t.promotions;

/**
 * Edición de una promoción publicada (ACTIVE/PAUSED): descripción, condiciones y extender el fin.
 * B-1 (revisión de INC-08): vaciar la fecha conserva el fin actual; para quitarlo hay que marcar "Sin fecha de fin"
 * (solo si hoy tiene fin), que es irreversible. Sin fin actual no se ofrece fecha: ponerla acortaría la vigencia.
 */
export function LiveEditForm({
  action,
  endDate,
  description,
  terms,
}: {
  action: FormAction<unknown>;
  endDate: string | null;
  description: string | null;
  terms: string | null;
}) {
  const [noEnd, setNoEnd] = React.useState(false);
  return (
    <ActionForm action={action} successMessage={s.saved} className={`sm:grid-cols-2 ${PROMO_FORM_CONTROLS}`}>
      {endDate !== null ? (
        <>
          <TextField
            label={s.fields.endDate}
            name="endDate"
            type="date"
            min={endDate}
            defaultValue={endDate}
            disabled={noEnd}
            hint={s.fields.endDateLiveHint}
          />
          <div className="sm:col-span-2 [&_label]:min-h-11 [&_label]:cursor-pointer [&_label]:py-2" onChange={(e) => setNoEnd((e.target as HTMLInputElement).checked)}>
            <CheckboxField label={s.fields.noEnd} name="noEnd" hint={s.fields.noEndHint} />
          </div>
        </>
      ) : (
        <Alert className="sm:col-span-2">{s.fields.noEndCurrent}</Alert>
      )}
      <TextAreaField className="sm:col-span-2" label={s.fields.description} name="description" defaultValue={description ?? ""} maxLength={500} />
      <TextAreaField className="sm:col-span-2" label={s.fields.terms} name="terms" defaultValue={terms ?? ""} maxLength={1000} hint={s.fields.termsHint} />
      <div className="sm:col-span-2">
        <SubmitButton size="lg" className="w-full sm:w-auto" pendingText={s.saving}>
          {s.save}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
