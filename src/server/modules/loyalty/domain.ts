/**
 * Reglas de negocio puras (sin E/S) para sellos y recompensas.
 * El servicio las evalúa con la tarjeta BLOQUEADA (SELECT … FOR UPDATE).
 */
import type { CardStatus, ProgramStatus } from "@/generated/prisma/enums";

export interface ProgramRules {
  status: ProgramStatus;
  startsAt: Date;
  endsAt: Date | null;
  stampsRequired: number;
  maxStampsPerDay: number | null;
  cardExpiryDays: number | null;
  rewardExpiryDays: number | null;
}

export interface CardSnapshot {
  status: CardStatus;
  stampCount: number;
  lastStampAt: Date | null;
  expiresAt: Date | null;
}

export type StampDenial =
  | "CARD_NOT_ACTIVE"
  | "CARD_EXPIRED"
  | "PROGRAM_INACTIVE"
  | "PROGRAM_NOT_STARTED"
  | "PROGRAM_ENDED"
  | "REWARD_PENDING"
  | "COOLDOWN"
  | "DAILY_LIMIT";

export const STAMP_DENIAL_MESSAGE: Record<StampDenial, string> = {
  CARD_NOT_ACTIVE: "La tarjeta no está activa.",
  CARD_EXPIRED: "La tarjeta venció por inactividad.",
  PROGRAM_INACTIVE: "El programa no está activo.",
  PROGRAM_NOT_STARTED: "El programa aún no ha comenzado.",
  PROGRAM_ENDED: "El programa ya finalizó.",
  REWARD_PENDING: "La tarjeta está completa: canjea la recompensa antes de sumar más sellos.",
  COOLDOWN: "Ya se registró un sello hace muy poco en esta tarjeta.",
  DAILY_LIMIT: "Se alcanzó el máximo de sellos por día para esta tarjeta.",
};

export function programAvailability(p: Pick<ProgramRules, "status" | "startsAt" | "endsAt">, now: Date): StampDenial | null {
  if (p.status !== "ACTIVE") return "PROGRAM_INACTIVE";
  if (p.startsAt > now) return "PROGRAM_NOT_STARTED";
  if (p.endsAt && p.endsAt <= now) return "PROGRAM_ENDED";
  return null;
}

export function isCardExpired(card: Pick<CardSnapshot, "status" | "expiresAt">, now: Date): boolean {
  return card.status === "ACTIVE" && card.expiresAt !== null && card.expiresAt <= now;
}

export function evaluateStamp(
  card: CardSnapshot,
  program: ProgramRules,
  ctx: { now: Date; cooldownSeconds: number; stampsToday: number; hasAvailableReward: boolean },
): StampDenial | null {
  if (card.status === "EXPIRED" || isCardExpired(card, ctx.now)) return "CARD_EXPIRED";
  if (card.status !== "ACTIVE") return "CARD_NOT_ACTIVE";
  const availability = programAvailability(program, ctx.now);
  if (availability) return availability;
  if (ctx.hasAvailableReward || card.stampCount >= program.stampsRequired) return "REWARD_PENDING";
  if (
    ctx.cooldownSeconds > 0 &&
    card.lastStampAt &&
    ctx.now.getTime() - card.lastStampAt.getTime() < ctx.cooldownSeconds * 1000
  ) {
    return "COOLDOWN";
  }
  if (program.maxStampsPerDay !== null && ctx.stampsToday >= program.maxStampsPerDay) return "DAILY_LIMIT";
  return null;
}

export function addDays(date: Date, days: number | null): Date | null {
  return days === null ? null : new Date(date.getTime() + days * 86_400_000);
}

/** Resultado de sumar un sello: nuevo saldo y si se completa la tarjeta. */
export function applyStamp(stampCount: number, stampsRequired: number) {
  const next = stampCount + 1;
  return { stampCount: next, completes: next >= stampsRequired };
}

/** Ajuste manual: el saldo resultante debe quedar en [0, requerido]. */
export function validateAdjustment(stampCount: number, delta: number, stampsRequired: number): string | null {
  if (!Number.isInteger(delta) || delta === 0) return "El ajuste debe ser un número entero distinto de cero.";
  const next = stampCount + delta;
  if (next < 0) return "El saldo no puede quedar negativo.";
  if (next > stampsRequired) return `El saldo no puede superar ${stampsRequired} sellos.`;
  return null;
}
