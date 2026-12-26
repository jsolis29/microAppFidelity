/**
 * Citas recurrentes: reglas puras (sin E/S). Una serie repite la misma cita (barbero, servicio y hora LOCAL) cada
 * N semanas durante M meses. Todas las citas se crean de una vez: ocupan el horario desde el primer día.
 */
import { addDaysToDate, availableSlots, overlaps, parseLocalDate, zonedTimeToUtc, type Interval, type Shift } from "./scheduling";

/** Cada cuántas semanas: 1 = todas las semanas, 2 = cada 15 días. */
export const RECURRENCE_WEEKS = [1, 2, 3, 4] as const;
/** Durante cuántos meses (máximo un año). */
export const RECURRENCE_MONTHS = [1, 2, 3, 6, 12] as const;

/** Suma meses a una fecha local; si el día no existe en el mes de destino, usa el último (31 ene + 1 mes = 28/29 feb). */
export function addMonthsToDate(date: string, months: number): string {
  const p = parseLocalDate(date);
  if (!p) throw new RangeError("fecha inválida");
  const first = new Date(Date.UTC(p.y, p.m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(p.d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Fechas locales de la serie, desde la primera cita hasta `months` meses después (sin incluir ese día). */
export function seriesDates(startDate: string, everyWeeks: number, months: number): string[] {
  const end = addMonthsToDate(startDate, months);
  const out: string[] = [];
  for (let d = startDate; d < end; d = addDaysToDate(d, everyWeeks * 7)) out.push(d);
  return out;
}

export type SeriesSkipReason = "BUSY" | "OFF";
export interface SeriesPlan {
  /** Inicios que se pueden agendar, en orden. */
  starts: Date[];
  /** Fechas que se omiten: el barbero ya tiene una cita (BUSY) o no atiende a esa hora (OFF). */
  skipped: { date: string; reason: SeriesSkipReason }[];
}

/** Revisa cada fecha con la misma regla que una cita suelta (`availableSlots`). La hora local se conserva todo el año. */
export function planSeries(input: {
  dates: string[];
  minuteOfDay: number;
  timezone: string;
  durationMinutes: number;
  shifts: Shift[];
  timeOff: Interval[];
  busy: Interval[];
  now: Date;
}): SeriesPlan {
  const plan: SeriesPlan = { starts: [], skipped: [] };
  for (const date of input.dates) {
    const start = zonedTimeToUtc(date, input.minuteOfDay, input.timezone);
    const slot = { start, end: new Date(start.getTime() + input.durationMinutes * 60_000) };
    const open = availableSlots({ date, timezone: input.timezone, shifts: input.shifts, timeOff: input.timeOff, busy: [], durationMinutes: input.durationMinutes, now: input.now });
    if (!open.some((s) => s.getTime() === start.getTime())) plan.skipped.push({ date, reason: "OFF" });
    else if (input.busy.some((b) => overlaps(slot, b))) plan.skipped.push({ date, reason: "BUSY" });
    else plan.starts.push(start);
  }
  return plan;
}
