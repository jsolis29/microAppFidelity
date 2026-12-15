import { z } from "zod";
import { t } from "@/i18n";
import { optionalText } from "@/server/lib/validation";
import { parsePriceToCents } from "@/server/modules/barbershop/domain";
import { parseLocalDate } from "@/server/modules/barbershop/scheduling";
import {
  BENEFIT_TYPES,
  checkBenefit,
  isBenefitAllowed,
  PROMOTION_DESCRIPTION_MAX,
  PROMOTION_NAME_MAX,
  PROMOTION_TEMPLATES,
  PROMOTION_TERMS_MAX,
  type BenefitType,
} from "./domain";

const e = t.promotions.errors;

const localDate = z
  .string({ error: e.startRequired })
  .trim()
  .refine((v) => parseLocalDate(v) !== null, e.dateInvalid);

const optionalLocalDate = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === "" ? null : v.trim()))
  .refine((v) => v === null || parseLocalDate(v) !== null, e.dateInvalid);

const description = optionalText(PROMOTION_DESCRIPTION_MAX, e.descriptionTooLong);
const terms = optionalText(PROMOTION_TERMS_MAX, e.termsTooLong);

/**
 * Formulario completo (borrador). Las fechas son días de calendario en la zona del negocio ("AAAA-MM-DD"):
 * el servicio las convierte a [inicio del primer día, inicio del día siguiente al último).
 * El beneficio llega en campos separados (`percent`, `amount` en unidades de la moneda, `benefitText`) y sale
 * normalizado como `benefitValue` (entero; centavos en FIXED_AMOUNT) o `benefitText`.
 */
export const promotionDraftSchema = z
  .object({
    template: z.enum(PROMOTION_TEMPLATES, { error: e.templateInvalid }),
    name: z.string({ error: e.nameRequired }).trim().min(1, e.nameRequired).max(PROMOTION_NAME_MAX, e.nameTooLong),
    description,
    benefitType: z.enum(BENEFIT_TYPES, { error: e.benefitTypeInvalid }),
    percent: z.union([z.string(), z.number()]).optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    benefitText: z.string().optional(),
    terms,
    startDate: localDate,
    endDate: optionalLocalDate,
  })
  .transform((d, ctx) => {
    if (!isBenefitAllowed(d.template, d.benefitType)) {
      ctx.addIssue({ code: "custom", path: ["benefitType"], message: e.benefitNotForTemplate });
      return z.NEVER;
    }
    const benefit = normalizeBenefit(d.benefitType, d);
    const problem = checkBenefit(benefit);
    if (problem) {
      const [path, message] =
        problem === "PERCENT_RANGE"
          ? ["percent", e.percentRange]
          : problem === "AMOUNT_RANGE"
            ? ["amount", e.amountRange]
            : problem === "TEXT_REQUIRED"
              ? ["benefitText", e.benefitTextRequired]
              : ["benefitText", e.benefitTextTooLong];
      ctx.addIssue({ code: "custom", path: [path], message });
      return z.NEVER;
    }
    if (d.endDate !== null && d.endDate < d.startDate) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: e.endBeforeStart });
      return z.NEVER;
    }
    return {
      template: d.template,
      name: d.name,
      description: d.description ?? null,
      terms: d.terms ?? null,
      startDate: d.startDate,
      endDate: d.endDate,
      ...benefit,
    };
  });

function normalizeBenefit(type: BenefitType, d: { percent?: string | number; amount?: string | number; benefitText?: string }) {
  switch (type) {
    case "PERCENT": {
      const raw = String(d.percent ?? "").trim();
      const n = /^\d{1,3}$/.test(raw) ? Number(raw) : null;
      return { benefitType: type, benefitValue: n, benefitText: null };
    }
    case "FIXED_AMOUNT":
      return { benefitType: type, benefitValue: parsePriceToCents(String(d.amount ?? "")), benefitText: null };
    case "CUSTOM": {
      const text = (d.benefitText ?? "").trim();
      return { benefitType: type, benefitValue: null, benefitText: text || null };
    }
  }
}

export type PromotionDraftInput = z.output<typeof promotionDraftSchema>;

/**
 * Texto de la edición en vivo: omitido (`undefined`) = conservar el valor actual; una cadena vacía (o solo
 * espacios) = borrarlo (`null`). Así `updatePromotion(..., {})` no borra nada por accidente (B-1).
 */
const liveText = (max: number, message: string) =>
  z
    .union([z.string().trim().max(max, message), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v : null));

/** Casilla de formulario: "on"/"true"/true = marcada. */
const checkbox = z
  .union([z.boolean(), z.literal("on"), z.literal("true")])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

/**
 * Edición de una promoción publicada (ACTIVE/PAUSED): solo descripción, condiciones y fin. Lo demás se ignora.
 * `endDate` vacío u omitido = conservar el fin actual (`null` aquí significa "sin cambio"); quitar el fin exige
 * `noEnd` explícito, que manda sobre `endDate`.
 */
export const promotionLiveSchema = z.object({
  description: liveText(PROMOTION_DESCRIPTION_MAX, e.descriptionTooLong),
  terms: liveText(PROMOTION_TERMS_MAX, e.termsTooLong),
  endDate: optionalLocalDate,
  noEnd: checkbox,
});

/** Campos que el formulario envía vacíos para borrarlos (ver `formToObject(..., { keepEmpty })`). */
export const PROMOTION_CLEARABLE_FIELDS = ["description", "terms"] as const;

export const promotionTransitionSchema = z.object({
  to: z.enum(["ACTIVE", "PAUSED", "ENDED"], { error: e.transitionInvalid }),
});
