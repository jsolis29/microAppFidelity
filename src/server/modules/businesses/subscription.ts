/**
 * Reglas puras de la suscripción de un negocio (prueba gratuita + pago anual).
 * Un negocio tiene acceso mientras `now < max(trialEndsAt, paidUntil)`; sin fechas no hay acceso.
 */

export type SubscriptionStatus = "TRIAL" | "ACTIVE" | "EXPIRED";

export interface SubscriptionDates {
  trialEndsAt: Date | null;
  paidUntil: Date | null;
}

export interface SubscriptionState {
  status: SubscriptionStatus;
  /** Fin del acceso: max(trialEndsAt, paidUntil). `null` si nunca tuvo prueba ni pago. */
  endsAt: Date | null;
  /** Días que faltan, redondeados hacia arriba (0 si venció). */
  daysLeft: number;
  /** Si alguna vez pagó (para distinguir "terminó la prueba" de "venció la suscripción"). */
  everPaid: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Duración de una suscripción pagada. */
export const SUBSCRIPTION_PERIOD_YEARS = 1;
/** Con estos días o menos de prueba se avisa en el panel. */
export const TRIAL_WARNING_DAYS = 7;

export function accessEndsAt({ trialEndsAt, paidUntil }: SubscriptionDates): Date | null {
  if (!trialEndsAt) return paidUntil;
  if (!paidUntil) return trialEndsAt;
  return trialEndsAt > paidUntil ? trialEndsAt : paidUntil;
}

export function hasSubscriptionAccess(dates: SubscriptionDates, now: Date = new Date()): boolean {
  const end = accessEndsAt(dates);
  return end !== null && now.getTime() < end.getTime();
}

export function subscriptionState(dates: SubscriptionDates, now: Date = new Date()): SubscriptionState {
  const endsAt = accessEndsAt(dates);
  const everPaid = dates.paidUntil !== null;
  if (!endsAt || now.getTime() >= endsAt.getTime()) return { status: "EXPIRED", endsAt, daysLeft: 0, everPaid };
  const daysLeft = Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS);
  const paidActive = dates.paidUntil !== null && now.getTime() < dates.paidUntil.getTime();
  return { status: paidActive ? "ACTIVE" : "TRIAL", endsAt, daysLeft, everPaid };
}

/** Fin de la prueba para un negocio creado en `now` con `days` días de prueba. */
export function trialEndFrom(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

/** Nuevo `paidUntil` al registrar un pago anual: max(now, paidUntil actual) + 1 año. */
export function nextPaidUntil(current: Date | null, now: Date = new Date()): Date {
  const base = current && current.getTime() > now.getTime() ? current : now;
  const next = new Date(base.getTime());
  next.setUTCFullYear(next.getUTCFullYear() + SUBSCRIPTION_PERIOD_YEARS);
  return next;
}

/** El aviso de fin de prueba (no bloqueante) se muestra con ≤ TRIAL_WARNING_DAYS días. */
export function shouldWarnTrial(state: SubscriptionState): boolean {
  return state.status === "TRIAL" && state.daysLeft <= TRIAL_WARNING_DAYS;
}
