/**
 * Reglas puras de los indicadores de citas (INC-06, CIT-15). Sin I/O: las prueba `tests/unit`.
 */
import { addDaysToDate, mergeIntervals, parseLocalDate, weekdayOf, zonedTimeToUtc, type Interval, type Shift } from "./scheduling";

/** Rango máximo de los indicadores, en días locales (inclusive). */
export const MAX_STATS_RANGE_DAYS = 92;
/** Por debajo de este denominador la tasa de no asistencia no se muestra (CIT-RN-28). */
export const NO_SHOW_RATE_MIN_SAMPLE = 5;
/** Días distintos con visita, dentro del rango, para contar a un cliente como recurrente. */
export const RECURRING_MIN_VISIT_DAYS = 2;

/** Rango mínimo para mostrar "Recurrentes": con menos días casi siempre daría 0 y confundiría (PO INC-06 N-1). */
export const RECURRING_MIN_RANGE_DAYS = 14;

/** Recurrentes del rango, o null ("—") si el rango es menor de 14 días. */
export function recurringInRange(count: number, from: string, to: string): number | null {
  return rangeDays(from, to) < RECURRING_MIN_RANGE_DAYS ? null : count;
}

/** Días de calendario entre dos fechas, ambas incluidas (1 = el mismo día). */
export function rangeDays(from: string, to: string): number {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  if (!a || !b) throw new RangeError(`Rango inválido: ${from}..${to}`);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000) + 1;
}

export type StatsRangeProblem = "ORDER" | "TOO_LONG";

export function statsRangeProblem(from: string, to: string, maxDays = MAX_STATS_RANGE_DAYS): StatsRangeProblem | null {
  if (to < from) return "ORDER";
  if (rangeDays(from, to) > maxDays) return "TOO_LONG";
  return null;
}

/** Fechas locales del rango, en orden. */
export function datesInRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysToDate(d, 1)) out.push(d);
  return out;
}

/** NO_SHOW / (COMPLETED + NO_SHOW); null si la muestra es menor que `minSample` (se muestra "—"). */
export function noShowRate(completed: number, noShow: number, minSample = NO_SHOW_RATE_MIN_SAMPLE): number | null {
  const denominator = completed + noShow;
  if (denominator < Math.max(1, minSample)) return null;
  return noShow / denominator;
}

/** Ocupación = minutos reservados / minutos disponibles; null si no hay horario disponible. */
export function occupancyRate(bookedMinutes: number, availableMinutes: number): number | null {
  return availableMinutes > 0 ? bookedMinutes / availableMinutes : null;
}

/** Partes de `blocks` que no tocan ningún intervalo de `cuts`. */
export function subtractIntervals(blocks: Interval[], cuts: Interval[]): Interval[] {
  const holes = mergeIntervals(cuts);
  const out: Interval[] = [];
  for (const block of mergeIntervals(blocks)) {
    let cursor = block.start;
    for (const h of holes) {
      if (h.end <= cursor || h.start >= block.end) continue;
      if (h.start > cursor) out.push({ start: cursor, end: h.start });
      if (h.end > cursor) cursor = h.end;
      if (cursor >= block.end) break;
    }
    if (cursor < block.end) out.push({ start: cursor, end: block.end });
  }
  return out;
}

/**
 * Minutos de horario disponible de un barbero en el rango de días locales [from, to]: turnos del horario
 * semanal de cada día (en la zona del negocio, fusionados como en la disponibilidad) menos sus días libres.
 * En días de cambio de hora cuenta el tiempo real (un turno que cruza el salto dura una hora más o menos).
 */
export function availableMinutes(input: { from: string; to: string; timezone: string; shifts: Shift[]; timeOff: Interval[] }): number {
  let ms = 0;
  for (const date of datesInRange(input.from, input.to)) {
    const weekday = weekdayOf(date);
    const blocks = input.shifts
      .filter((s) => s.weekday === weekday)
      .map((s) => ({ start: zonedTimeToUtc(date, s.startMinute, input.timezone), end: zonedTimeToUtc(date, s.endMinute, input.timezone) }));
    for (const free of subtractIntervals(blocks, input.timeOff)) ms += free.end.getTime() - free.start.getTime();
  }
  return Math.round(ms / 60_000);
}
