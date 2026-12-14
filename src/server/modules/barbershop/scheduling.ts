/**
 * Reglas puras de horarios y disponibilidad (sin E/S ni dependencias: solo Intl).
 *
 * Convenciones:
 *  - Fechas de calendario como "YYYY-MM-DD" (día local del negocio).
 *  - Horas como minutos desde las 00:00 locales (0–1440, fin exclusivo).
 *  - weekday: 0 = domingo … 6 = sábado (Date.getUTCDay() sobre la fecha de calendario; EXTRACT(DOW) en SQL).
 *  - Instantes en UTC (Date). Los intervalos son semiabiertos [start, end).
 */

export const MINUTES_PER_DAY = 1440;
export const SHIFT_MINUTE_STEP = 5;
export const MAX_SHIFTS_PER_DAY = 4;
export const DEFAULT_SLOT_STEP = 15;

export interface Shift {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface Interval {
  start: Date;
  end: Date;
}

// ───────────────────────── Fechas y zonas horarias ─────────────────────────

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Valida "YYYY-MM-DD" como fecha real del calendario y devuelve sus partes. */
export function parseLocalDate(date: string): { y: number; m: number; d: number } | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

/** Día de la semana de una fecha de calendario (no depende de la zona horaria). */
export function weekdayOf(date: string): number {
  const p = parseLocalDate(date);
  if (!p) throw new RangeError(`Fecha inválida: ${date}`);
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

/** Suma días a una fecha de calendario. */
export function addDaysToDate(date: string, days: number): string {
  const p = parseLocalDate(date);
  if (!p) throw new RangeError(`Fecha inválida: ${date}`);
  return new Date(Date.UTC(p.y, p.m - 1, p.d + days)).toISOString().slice(0, 10);
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatters.set(timeZone, f);
  }
  return f;
}

/** Fecha y hora de pared de un instante en la zona dada. */
export function localParts(instant: Date, timeZone: string) {
  const parts: Record<string, number> = {};
  for (const p of partsFormatter(timeZone).formatToParts(instant)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return { y: parts.year!, m: parts.month!, d: parts.day!, hour: parts.hour!, minute: parts.minute!, second: parts.second! };
}

/** Desfase (ms) de la zona respecto de UTC en ese instante (hora local − UTC). */
export function tzOffsetMs(instant: Date, timeZone: string): number {
  const p = localParts(instant, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hour, p.minute, p.second);
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * Hora local (fecha + minutos del día) → instante UTC.
 * - Hora inexistente (salto de primavera): se desplaza hacia adelante (02:30 → 03:30).
 * - Hora repetida (retroceso de otoño): se toma la primera ocurrencia.
 * Acepta minute = 1440 (medianoche del día siguiente).
 */
export function zonedTimeToUtc(date: string, minuteOfDay: number, timeZone: string): Date {
  const p = parseLocalDate(date);
  if (!p) throw new RangeError(`Fecha inválida: ${date}`);
  const wall = Date.UTC(p.y, p.m - 1, p.d) + minuteOfDay * 60_000;
  const o1 = tzOffsetMs(new Date(wall), timeZone);
  const t1 = wall - o1;
  const o2 = tzOffsetMs(new Date(t1), timeZone);
  if (o1 === o2) return new Date(t1);
  const t2 = wall - o2;
  const o3 = tzOffsetMs(new Date(t2), timeZone);
  if (o2 === o3) return new Date(t2);
  // Hueco del cambio de hora: ninguna interpretación es exacta; se elige la posterior.
  return new Date(Math.max(t1, t2));
}

/** Instante UTC → fecha de calendario y minuto del día en la zona dada. */
export function utcToZoned(instant: Date, timeZone: string): { date: string; minute: number } {
  const p = localParts(instant, timeZone);
  const date = `${String(p.y).padStart(4, "0")}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  return { date, minute: p.hour * 60 + p.minute };
}

/** Fecha de hoy en la zona del negocio. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return utcToZoned(now, timeZone).date;
}

/** [00:00, 24:00) locales de una fecha, en UTC (dura 23 o 25 h en días de cambio de hora). */
export function localDayBounds(date: string, timeZone: string): Interval {
  return { start: zonedTimeToUtc(date, 0, timeZone), end: zonedTimeToUtc(date, MINUTES_PER_DAY, timeZone) };
}

// ───────────────────────── Horas "HH:MM" ─────────────────────────

/** "HH:MM" → minutos (acepta "24:00" como fin del día). */
export function parseTimeOfDay(value: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

export function formatTimeOfDay(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

// ───────────────────────── Validación del horario semanal ─────────────────────────

export type ShiftProblem = "WEEKDAY" | "RANGE" | "STEP" | "ORDER" | "OVERLAP" | "TOO_MANY";

/** Problemas del horario semanal (lista vacía = válido). Turnos contiguos (12:00–12:00) no se solapan. */
export function validateWeeklySchedule(shifts: Shift[]): { index: number; problem: ShiftProblem }[] {
  const issues: { index: number; problem: ShiftProblem }[] = [];
  shifts.forEach((s, index) => {
    if (!Number.isInteger(s.weekday) || s.weekday < 0 || s.weekday > 6) issues.push({ index, problem: "WEEKDAY" });
    else if (!Number.isInteger(s.startMinute) || !Number.isInteger(s.endMinute) || s.startMinute < 0 || s.endMinute > MINUTES_PER_DAY) {
      issues.push({ index, problem: "RANGE" });
    } else if (s.startMinute % SHIFT_MINUTE_STEP !== 0 || s.endMinute % SHIFT_MINUTE_STEP !== 0) issues.push({ index, problem: "STEP" });
    else if (s.startMinute >= s.endMinute) issues.push({ index, problem: "ORDER" });
  });
  if (issues.length) return issues;
  for (let day = 0; day <= 6; day++) {
    const ofDay = shifts
      .map((s, index) => ({ ...s, index }))
      .filter((s) => s.weekday === day)
      .sort((a, b) => a.startMinute - b.startMinute);
    if (ofDay.length > MAX_SHIFTS_PER_DAY) issues.push({ index: ofDay[MAX_SHIFTS_PER_DAY]!.index, problem: "TOO_MANY" });
    for (let i = 1; i < ofDay.length; i++) {
      if (ofDay[i]!.startMinute < ofDay[i - 1]!.endMinute) issues.push({ index: ofDay[i]!.index, problem: "OVERLAP" });
    }
  }
  return issues;
}

// ───────────────────────── Disponibilidad ─────────────────────────

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

export interface AvailabilityInput {
  /** Día local del negocio "YYYY-MM-DD". */
  date: string;
  timezone: string;
  /** Horario semanal completo del barbero (se filtran los turnos del día). */
  shifts: Shift[];
  timeOff: Interval[];
  /** Ocupación existente (citas desde INC-03). */
  busy: Interval[];
  durationMinutes: number;
  stepMinutes?: number;
  now: Date;
}

/**
 * Inicios disponibles (UTC, ordenados, sin duplicados) para un servicio de `durationMinutes`:
 *  - Los turnos del día se convierten a UTC y se FUSIONAN si se tocan o se solapan (09:00–12:00 + 12:00–18:00
 *    = 09:00–18:00): un servicio puede cruzar el límite entre turnos contiguos.
 *  - [inicio, inicio + duración) cae entero dentro de un bloque fusionado, no toca días libres ni ocupación
 *    y no empieza en el pasado.
 *  - Los inicios caen en la rejilla LOCAL de `stepMinutes` contada desde la medianoche local (:00, :15, :30, :45
 *    con paso 15), no desde el inicio de cada turno. Se evalúa en hora de pared, así que en días de cambio de hora
 *    también vale (en el retroceso de otoño, la hora repetida ofrece sus dos ocurrencias reales).
 * `stepMinutes` debe ser múltiplo de 5 (los turnos y los desfases horarios lo son).
 */
export function availableSlots(input: AvailabilityInput): Date[] {
  const step = input.stepMinutes ?? DEFAULT_SLOT_STEP;
  if (!Number.isInteger(step) || step <= 0 || step % SHIFT_MINUTE_STEP !== 0) throw new RangeError("stepMinutes inválido");
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes <= 0) throw new RangeError("durationMinutes inválido");
  const weekday = weekdayOf(input.date);
  const durationMs = input.durationMinutes * 60_000;
  const tickMs = SHIFT_MINUTE_STEP * 60_000;
  const blocked = [...input.timeOff, ...input.busy];

  const blocks = mergeIntervals(
    input.shifts
      .filter((s) => s.weekday === weekday)
      .map((s) => ({
        start: zonedTimeToUtc(input.date, s.startMinute, input.timezone),
        end: zonedTimeToUtc(input.date, s.endMinute, input.timezone),
      })),
  );

  const out: Date[] = [];
  for (const block of blocks) {
    // Se recorre en tiempo real de 5 en 5 minutos y se conserva cada instante cuya hora LOCAL cae en la rejilla.
    for (let start = block.start.getTime(); start + durationMs <= block.end.getTime(); start += tickMs) {
      if (start < input.now.getTime()) continue;
      if (utcToZoned(new Date(start), input.timezone).minute % step !== 0) continue;
      const slot = { start: new Date(start), end: new Date(start + durationMs) };
      if (blocked.some((b) => overlaps(slot, b))) continue;
      out.push(slot.start);
    }
  }
  return out;
}

/** Ordena y fusiona intervalos que se solapan o se tocan. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: Interval[] = [];
  for (const i of sorted) {
    const last = merged.at(-1);
    if (last && i.start <= last.end) {
      if (i.end > last.end) last.end = i.end;
    } else {
      merged.push({ start: i.start, end: i.end });
    }
  }
  return merged;
}

/** Día libre: fechas inclusive y, opcionalmente, horas. Sin horas = días completos. */
export function timeOffInterval(
  input: { startDate: string; endDate: string; startMinute?: number | null; endMinute?: number | null },
  timeZone: string,
): Interval {
  const withTimes = input.startMinute != null && input.endMinute != null;
  const start = zonedTimeToUtc(input.startDate, withTimes ? input.startMinute! : 0, timeZone);
  const end = withTimes
    ? zonedTimeToUtc(input.endDate, input.endMinute!, timeZone)
    : zonedTimeToUtc(addDaysToDate(input.endDate, 1), 0, timeZone);
  return { start, end };
}

/**
 * ¿El intervalo cae entero dentro del horario del barbero en su día local?
 * Usa los mismos bloques fusionados que `availableSlots` (turnos contiguos cuentan como uno).
 */
export function isWithinShifts(interval: Interval, shifts: Shift[], timeZone: string): boolean {
  const date = utcToZoned(interval.start, timeZone).date;
  const weekday = weekdayOf(date);
  const blocks = mergeIntervals(
    shifts
      .filter((s) => s.weekday === weekday)
      .map((s) => ({ start: zonedTimeToUtc(date, s.startMinute, timeZone), end: zonedTimeToUtc(date, s.endMinute, timeZone) })),
  );
  return blocks.some((b) => b.start <= interval.start && interval.end <= b.end);
}
