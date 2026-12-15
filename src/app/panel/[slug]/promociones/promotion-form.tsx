"use client";

import * as React from "react";
import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { TEMPLATE_BENEFITS, type BenefitType, type PromotionTemplate } from "@/server/modules/promotions/domain";
import { PROMO_FORM_CONTROLS } from "./promotion-ui";

const s = t.promotions;
const f = s.fields;

export interface PromotionFormValues {
  name?: string;
  description?: string | null;
  benefitType?: BenefitType;
  percent?: string;
  amount?: string;
  benefitText?: string | null;
  terms?: string | null;
  startDate: string;
  endDate?: string | null;
}

/**
 * Formulario completo de una promoción en borrador. El tipo (plantilla) fija qué beneficios se ofrecen;
 * solo se muestra el campo del beneficio elegido. La validación real está en el servidor (Zod + CHECKs).
 */
export function PromotionForm({
  action,
  template,
  currencySymbol,
  minDate,
  values,
  submitLabel,
  successMessage,
}: {
  action: FormAction<unknown>;
  template: PromotionTemplate;
  currencySymbol: string;
  minDate: string;
  values: PromotionFormValues;
  submitLabel: string;
  successMessage?: string;
}) {
  const options = TEMPLATE_BENEFITS[template];
  const [benefitType, setBenefitType] = React.useState<BenefitType>(
    values.benefitType && options.includes(values.benefitType) ? values.benefitType : options[0]!,
  );

  return (
    <ActionForm action={action} successMessage={successMessage} className={`sm:grid-cols-2 ${PROMO_FORM_CONTROLS}`}>
      <input type="hidden" name="template" value={template} />
      <TextField className="sm:col-span-2" label={f.name} name="name" defaultValue={values.name ?? s.templates[template].name} maxLength={80} required />
      {options.length > 1 ? (
        <SelectField
          label={f.benefitType}
          name="benefitType"
          value={benefitType}
          onChange={(ev) => setBenefitType(ev.target.value as BenefitType)}
          options={options.map((o) => ({ value: o, label: s.benefitTypes[o] }))}
        />
      ) : (
        <input type="hidden" name="benefitType" value={benefitType} />
      )}
      {benefitType === "PERCENT" ? (
        <TextField label={f.percent} name="percent" type="number" inputMode="numeric" min={1} max={100} step={1} defaultValue={values.percent ?? ""} hint={f.percentHint} required />
      ) : benefitType === "FIXED_AMOUNT" ? (
        <TextField label={`${f.amount} (${currencySymbol})`} name="amount" inputMode="decimal" defaultValue={values.amount ?? ""} hint={f.amountHint} required />
      ) : (
        <TextField className="sm:col-span-2" label={f.benefitText} name="benefitText" defaultValue={values.benefitText ?? ""} maxLength={120} hint={f.benefitTextHint} required />
      )}
      <TextField label={f.startDate} name="startDate" type="date" defaultValue={values.startDate} required />
      <TextField label={f.endDate} name="endDate" type="date" min={minDate} defaultValue={values.endDate ?? ""} hint={f.endDateHint} />
      <TextAreaField className="sm:col-span-2" label={f.description} name="description" defaultValue={values.description ?? ""} maxLength={500} />
      <TextAreaField className="sm:col-span-2" label={f.terms} name="terms" defaultValue={values.terms ?? ""} maxLength={1000} hint={f.termsHint} />
      <div className="sm:col-span-2">
        <SubmitButton size="lg" className="w-full sm:w-auto" pendingText={s.saving}>
          {submitLabel}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
