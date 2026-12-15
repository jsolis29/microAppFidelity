/**
 * Reglas puras del envío manual asistido (INC-11: PRO-08, PRO-09, PRO-10, PRO-RN-14 a 19, PRO-RN-29). Sin E/S: las
 * usan el servicio (`campaign-send.ts`) y el navegador (aviso de horario y número enmascarado).
 *
 * Estados de un destinatario:
 *   PENDING ──abrir──▶ OPENED ──"Lo envié"──▶ MARKED_SENT
 *      │                 │  └──abrir otra vez (openedAt no cambia)
 *      └──saltar──▶ SKIPPED ◀──saltar──┘
 *   PENDING u OPENED ──revalidación al abrir o anonimización──▶ EXCLUDED (terminal)
 *   MARKED_SENT o SKIPPED ──deshacer (< 10 min)──▶ el estado anterior (OPENED, o PENDING si nunca se abrió)
 *
 * "Abrir" no es enviar (PRO-RN-15): solo MARKED_SENT cuenta como enviado (y para el límite de frecuencia).
 */
import { es } from "@/i18n/es";
import { utcToZoned } from "@/server/modules/barbershop/scheduling";

export const RECIPIENT_STATUSES = ["PENDING", "OPENED", "MARKED_SENT", "SKIPPED", "EXCLUDED"] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];

/** PRO-RN-14: tope de destinatarios por campaña manual (protege el número del negocio). */
export const MAX_RECIPIENTS_PER_CAMPAIGN = 100;

/** PRO-RN-16: "Lo envié" y "Saltar" se pueden deshacer durante 10 minutos. */
export const UNDO_WINDOW_MS = 10 * 60_000;

/** PRO-RN-29: horario de contacto en el modo manual (hora local del negocio). Fuera de él solo se avisa. */
export const CONTACT_HOURS = { start: 8, end: 20 } as const;

export type RecipientAction = "OPEN" | "MARK_SENT" | "SKIP" | "UNDO";

/** ¿Se puede hacer la acción desde este estado? (UNDO además exige la ventana: ver `undoProblem`). */
export function canApply(action: RecipientAction, status: RecipientStatus): boolean {
  switch (action) {
    case "OPEN":
    case "SKIP":
      return status === "PENDING" || status === "OPENED";
    case "MARK_SENT":
      // PRO-RN-17: solo lo que pasó por "Abrir WhatsApp".
      return status === "OPENED";
    case "UNDO":
      return status === "MARKED_SENT" || status === "SKIPPED";
  }
}

export interface UndoableRecipient {
  status: RecipientStatus;
  openedAt: Date | null;
  markedSentAt: Date | null;
  skippedAt: Date | null;
}

/** Cuándo se hizo la marca que se quiere deshacer (null si el estado no se deshace). */
export function markedAt(r: UndoableRecipient): Date | null {
  if (r.status === "MARKED_SENT") return r.markedSentAt;
  if (r.status === "SKIPPED") return r.skippedAt;
  return null;
}

/**
 * ¿Sigue abierta la ventana para deshacer? `now` debe ser la hora de la BASE (la marca la escribió la base): mezclar
 * relojes daría ventanas falsas. La ventana es [marca, marca + 10 min): a los 10 minutos exactos ya no se deshace.
 */
export function withinUndoWindow(at: Date, now: Date): boolean {
  const elapsed = now.getTime() - at.getTime();
  return elapsed >= 0 && elapsed < UNDO_WINDOW_MS;
}

/** Estado al que vuelve el destinatario al deshacer: el que tenía antes de la marca. */
export function undoTarget(r: UndoableRecipient): "OPENED" | "PENDING" {
  if (r.status === "MARKED_SENT") return "OPENED";
  return r.openedAt ? "OPENED" : "PENDING";
}

export type UndoProblem = "NOT_UNDOABLE" | "WINDOW_CLOSED";

export function undoProblem(r: UndoableRecipient, now: Date): UndoProblem | null {
  const at = markedAt(r);
  if (!canApply("UNDO", r.status) || !at) return "NOT_UNDOABLE";
  return withinUndoWindow(at, now) ? null : "WINDOW_CLOSED";
}

/** Momento en que se cierra la ventana para deshacer (para mostrarlo), o null. */
export function undoDeadline(r: UndoableRecipient): Date | null {
  const at = markedAt(r);
  return at ? new Date(at.getTime() + UNDO_WINDOW_MS) : null;
}

/** PRO-RN-29: ¿es fuera del horario de contacto (20:00 a 8:00) en la zona del negocio? */
export function isQuietHours(instant: Date, timeZone: string): boolean {
  const hour = Math.floor(utcToZoned(instant, timeZone).minute / 60);
  return hour >= CONTACT_HOURS.end || hour < CONTACT_HOURS.start;
}

/**
 * Número enmascarado para la lista (F-PRO-2): "+506 •••• 1234". Solo se conoce el código de país de Costa Rica (el
 * único con reglas en `phone.ts`); para otros países se muestran solo los 4 últimos dígitos. Sin número → "—".
 */
export function maskPhone(e164: string | null): string {
  if (!e164) return "—";
  const digits = e164.replace(/\D/g, "");
  const last4 = digits.slice(-4);
  if (digits.length < 8) return "••••";
  return e164.startsWith("+506") ? `+506 •••• ${last4}` : `•••• ${last4}`;
}

export interface RecipientCounts {
  PENDING: number;
  OPENED: number;
  MARKED_SENT: number;
  SKIPPED: number;
  EXCLUDED: number;
}

/**
 * Métricas honestas (PRO-RN-19, PRO-RN-34). `openedEver` = destinatarios con `openedAt` (se abrió el chat al menos una
 * vez, aunque después se haya saltado o excluido). "Abrir" no es enviar: un OPENED cuenta en "Abiertos" y no en
 * "Marcados como enviados" (CA-PRO-07). Nada se presenta como "entregado" ni "leído": en el modo manual nadie lo sabe.
 */
export function campaignMetrics(c: RecipientCounts, openedEver: number) {
  return {
    prepared: c.PENDING + c.OPENED + c.MARKED_SENT + c.SKIPPED + c.EXCLUDED,
    opened: openedEver,
    markedSent: c.MARKED_SENT,
    skippedOrExcluded: c.SKIPPED + c.EXCLUDED,
    skipped: c.SKIPPED,
    excluded: c.EXCLUDED,
    /** Chats abiertos sin confirmar: cuentan para el límite de frecuencia (revisión PO B-2 y N-5). */
    openedUnconfirmed: c.OPENED,
    /** Quedan por decidir: sin abrir o abiertos sin confirmar. */
    remaining: c.PENDING + c.OPENED,
  };
}
export type CampaignMetrics = ReturnType<typeof campaignMetrics>;

/** Textos del envío con un conteo: singular con 1 ("1 cliente", no "1 clientes"). */
export function sendCountText(key: "prepareConfirmTitle" | "prepared" | "closeOpenedWarning", n: number): string {
  const s = es.send;
  if (n === 1) return s[`${key}One`];
  return s[key].replace("{n}", String(n));
}
