/**
 * Reglas puras de las promociones (INC-08: PRO-01, PRO-02, PRO-03). Sin I/O; probadas en tests/unit.
 *
 * Estado guardado vs. estado efectivo (PRO-RN-02, sin cron):
 * - ENDED guardado → ENDED.
 * - ACTIVE o PAUSED con `endsAt <= now` → ENDED (vence sola al leer).
 * - ACTIVE con `startsAt > now` → SCHEDULED ("Programada"): ya está publicada, pero su vigencia no empezó.
 *   No cuenta como vigente: no admite campañas hasta que empiece (PRO-RN-03 exige estado efectivo ACTIVE).
 * - DRAFT sigue DRAFT aunque sus fechas hayan pasado: nunca se publicó y se puede corregir. Lo que se bloquea es
 *   activarla con la fecha de fin vencida (END_IN_PAST).
 */
import { formatMoney } from "@/i18n";

export const PROMOTION_STATUSES = ["DRAFT", "ACTIVE", "PAUSED", "ENDED"] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];
export type EffectivePromotionStatus = PromotionStatus | "SCHEDULED";
/** Nadie vuelve a DRAFT: los destinos posibles de un cambio de estado. */
export type TransitionTarget = Exclude<PromotionStatus, "DRAFT">;

export const BENEFIT_TYPES = ["PERCENT", "FIXED_AMOUNT", "CUSTOM"] as const;
export type BenefitType = (typeof BENEFIT_TYPES)[number];

/** Tipos de la UI (plantillas). Cumpleaños es P2 y no existe todavía. */
export const PROMOTION_TEMPLATES = ["PERCENT", "FIXED", "FREQUENCY", "INACTIVE", "CUSTOM"] as const;
export type PromotionTemplate = (typeof PROMOTION_TEMPLATES)[number];

export const PROMOTION_NAME_MAX = 80;
export const PROMOTION_DESCRIPTION_MAX = 500;
export const PROMOTION_TERMS_MAX = 1000;
export const BENEFIT_TEXT_MAX = 120;
/** Mismo tope que el precio de un servicio del catálogo (centavos). */
export const FIXED_AMOUNT_MAX_CENTS = 1_000_000_000;

/** PRO-RN-01: DRAFT → ACTIVE, ACTIVE ⇄ PAUSED, ACTIVE | PAUSED → ENDED. ENDED es terminal. */
export const PROMOTION_TRANSITIONS: Record<PromotionStatus, readonly TransitionTarget[]> = {
  DRAFT: ["ACTIVE"],
  ACTIVE: ["PAUSED", "ENDED"],
  PAUSED: ["ACTIVE", "ENDED"],
  ENDED: [],
};

export function canTransition(from: PromotionStatus, to: PromotionStatus): boolean {
  return (PROMOTION_TRANSITIONS[from] as readonly PromotionStatus[]).includes(to);
}

export interface PromotionTiming {
  status: PromotionStatus;
  startsAt: Date;
  endsAt: Date | null;
}

export function isPastEnd(p: { endsAt: Date | null }, now: Date): boolean {
  return p.endsAt !== null && p.endsAt.getTime() <= now.getTime();
}

export function effectiveStatus(p: PromotionTiming, now: Date): EffectivePromotionStatus {
  switch (p.status) {
    case "DRAFT":
    case "ENDED":
      return p.status;
    case "PAUSED":
      return isPastEnd(p, now) ? "ENDED" : "PAUSED";
    case "ACTIVE":
      if (isPastEnd(p, now)) return "ENDED";
      return p.startsAt.getTime() > now.getTime() ? "SCHEDULED" : "ACTIVE";
  }
}

/** PRO-RN-03 / CA-PRO-02: solo una promoción vigente (efectiva ACTIVE) admite campañas. */
export function canPrepareCampaign(p: PromotionTiming, now: Date): boolean {
  return effectiveStatus(p, now) === "ACTIVE";
}

export type TransitionProblem = "NOT_ALLOWED" | "ALREADY_ENDED" | "END_IN_PAST";

/** null si el cambio de estado es válido ahora; si no, el motivo. */
export function checkTransition(p: PromotionTiming, to: TransitionTarget, now: Date): TransitionProblem | null {
  if (effectiveStatus(p, now) === "ENDED") return "ALREADY_ENDED";
  if (!canTransition(p.status, to)) return "NOT_ALLOWED";
  // Solo un DRAFT puede llegar aquí con el fin vencido (ACTIVE/PAUSED vencidos ya son ENDED).
  if (to === "ACTIVE" && isPastEnd(p, now)) return "END_IN_PAST";
  return null;
}

/** Cambios de estado que la UI ofrece ahora (vacío si la promoción ya finalizó). */
export function availableTransitions(p: PromotionTiming, now: Date): TransitionTarget[] {
  return PROMOTION_TRANSITIONS[p.status].filter((to) => checkTransition(p, to, now) === null);
}

/**
 * Qué se puede editar (PRO-RN-01): todo en un DRAFT; en ACTIVE/PAUSED solo la descripción, las condiciones y
 * el fin (que solo se extiende); nada si ya finalizó (aunque sea por fecha).
 */
export type EditMode = "ALL" | "LIVE" | "NONE";
export const LIVE_EDITABLE_FIELDS = ["description", "terms", "endsAt"] as const;

export function editMode(p: PromotionTiming, now: Date): EditMode {
  const eff = effectiveStatus(p, now);
  if (eff === "DRAFT") return "ALL";
  if (eff === "ENDED") return "NONE";
  return "LIVE";
}

/**
 * En una promoción publicada, el fin solo se extiende: `null` (sin fin) siempre es una extensión;
 * poner fecha a una promoción sin fin la acortaría; una fecha nueva debe ser igual o posterior a la actual.
 */
export function isEndsAtExtension(current: Date | null, next: Date | null): boolean {
  if (next === null) return true;
  if (current === null) return false;
  return next.getTime() >= current.getTime();
}

/**
 * Fin pedido en la edición en vivo (B-1 de la revisión de INC-08). Un campo vacío u omitido (`requested = null`)
 * **conserva** el fin actual; quitarlo exige marcar `noEnd` ("Sin fecha de fin"), que manda sobre la fecha.
 * Después hay que validar el resultado con `isEndsAtExtension`.
 */
export function nextLiveEndsAt(current: Date | null, requested: Date | null, noEnd: boolean): Date | null {
  if (noEnd) return null;
  return requested ?? current;
}

/** Beneficio que ofrece cada plantilla (PO §2.1). El primero es el que se preselecciona. */
export const TEMPLATE_BENEFITS: Record<PromotionTemplate, readonly BenefitType[]> = {
  PERCENT: ["PERCENT"],
  FIXED: ["FIXED_AMOUNT"],
  FREQUENCY: ["PERCENT", "CUSTOM"],
  INACTIVE: ["PERCENT", "FIXED_AMOUNT", "CUSTOM"],
  CUSTOM: ["CUSTOM"],
};

export function isBenefitAllowed(template: PromotionTemplate, benefit: BenefitType): boolean {
  return TEMPLATE_BENEFITS[template].includes(benefit);
}

export function defaultBenefit(template: PromotionTemplate): BenefitType {
  return TEMPLATE_BENEFITS[template][0]!;
}

export interface BenefitData {
  benefitType: BenefitType;
  benefitValue: number | null;
  benefitText: string | null;
}

/** Texto del beneficio ("15 % de descuento", "₡2000 de descuento" o el texto libre). Lo reutiliza {beneficio} (PRO-RN-08). */
export function benefitLabel(b: BenefitData, currency: string): string {
  switch (b.benefitType) {
    case "PERCENT":
      return `${b.benefitValue ?? 0} % de descuento`;
    case "FIXED_AMOUNT":
      return `${formatMoney(b.benefitValue ?? 0, currency)} de descuento`;
    case "CUSTOM":
      return b.benefitText ?? "";
  }
}

/** Valida el beneficio (PRO-RN-04). Devuelve el campo del formulario con problema, o null. */
export type BenefitProblem = "PERCENT_RANGE" | "AMOUNT_RANGE" | "TEXT_REQUIRED" | "TEXT_TOO_LONG";

export function checkBenefit(b: BenefitData): BenefitProblem | null {
  switch (b.benefitType) {
    case "PERCENT":
      return b.benefitValue !== null && Number.isInteger(b.benefitValue) && b.benefitValue >= 1 && b.benefitValue <= 100
        ? null
        : "PERCENT_RANGE";
    case "FIXED_AMOUNT":
      return b.benefitValue !== null && Number.isInteger(b.benefitValue) && b.benefitValue > 0 && b.benefitValue <= FIXED_AMOUNT_MAX_CENTS
        ? null
        : "AMOUNT_RANGE";
    case "CUSTOM": {
      const text = b.benefitText?.trim() ?? "";
      if (text.length === 0) return "TEXT_REQUIRED";
      return text.length > BENEFIT_TEXT_MAX ? "TEXT_TOO_LONG" : null;
    }
  }
}

/** Nombre de la copia: "<nombre> (copia)", recortado para no pasar el máximo. */
export function duplicateName(name: string): string {
  const suffix = " (copia)";
  return `${name.slice(0, PROMOTION_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
}

/**
 * Fechas de la copia (PRO-RN-01: duplicar como borrador nuevo). Empieza hoy (o en su inicio original si aún no
 * llega) y conserva la duración; sin fin si la original no tenía.
 */
export function duplicateDates(src: { startsAt: Date; endsAt: Date | null }, todayStart: Date): { startsAt: Date; endsAt: Date | null } {
  const startsAt = new Date(Math.max(src.startsAt.getTime(), todayStart.getTime()));
  const endsAt = src.endsAt === null ? null : new Date(startsAt.getTime() + (src.endsAt.getTime() - src.startsAt.getTime()));
  return { startsAt, endsAt };
}

/** Orden de la lista: vigentes primero, luego programadas, pausadas, borradores y finalizadas. */
export const EFFECTIVE_STATUS_ORDER: Record<EffectivePromotionStatus, number> = {
  ACTIVE: 0,
  SCHEDULED: 1,
  PAUSED: 2,
  DRAFT: 3,
  ENDED: 4,
};
