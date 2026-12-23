/**
 * Reglas puras de la vista semanal de la agenda y del filtro de varios barberos (INC-12).
 * Sin E/S: fechas de calendario "YYYY-MM-DD" en la zona del negocio e instantes UTC.
 */
import { addDaysToDate, localDayBounds, utcToZoned, weekdayOf, zonedTimeToUtc, type Interval } from "./scheduling";

/** Máximo de barberos en el filtro (la URL se comparte; evita listas enormes). */
export const MAX_PROFESSIONAL_FILTER = 20;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lunes de la semana de una fecha (la semana empieza el lunes, igual que el editor de horarios). */
export function weekStartOf(date: string): string {
  const offset = (weekdayOf(date) + 6) % 7; // domingo (0) → 6 días atrás
  return addDaysToDate(date, -offset);
}

/** Las 7 fechas de la semana, de lunes a domingo. */
export function weekDates(date: string): string[] {
  const monday = weekStartOf(date);
  return Array.from({ length: 7 }, (_, i) => addDaysToDate(monday, i));
}

/** [lunes 00:00, lunes siguiente 00:00) locales, en UTC. */
export function localWeekBounds(date: string, timeZone: string): Interval {
  const monday = weekStartOf(date);
  return { start: zonedTimeToUtc(monday, 0, timeZone), end: zonedTimeToUtc(addDaysToDate(monday, 7), 0, timeZone) };
}

/** Agrupa por día local (según `startsAt` en la zona del negocio); conserva el orden de entrada y deja fuera lo que no cae en `dates`. */
export function groupByLocalDay<T extends { startsAt: Date }>(items: T[], dates: string[], timeZone: string): Map<string, T[]> {
  const out = new Map<string, T[]>(dates.map((d) => [d, []]));
  for (const item of items) out.get(utcToZoned(item.startsAt, timeZone).date)?.push(item);
  return out;
}

/**
 * Lee el parámetro `barbero` de la URL (uno o varios): solo UUID, sin repetir, como máximo 20.
 * Lo inválido se descarta para que un enlace viejo o editado a mano no rompa la página.
 */
export function readProfessionalFilter(raw: string | string[] | undefined): string[] {
  const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const v of values) {
    const id = v.trim().toLowerCase();
    if (UUID_RE.test(id) && !out.includes(id)) out.push(id);
    if (out.length === MAX_PROFESSIONAL_FILTER) break;
  }
  return out;
}

export type AgendaView = "dia" | "semana";

/** Vista pedida en `?vista=`: la semana por defecto; el día solo con `vista=dia`. */
export function parseAgendaView(v: unknown): AgendaView {
  return v === "dia" ? "dia" : "semana";
}

/** Enlace a la agenda conservando vista, fecha y barberos (para compartir). La semana es la vista por defecto. */
export function agendaHref(base: string, q: { vista?: AgendaView; fecha?: string; barberos?: string[] }): string {
  const params = new URLSearchParams();
  if (q.vista === "dia") params.set("vista", "dia");
  if (q.fecha) params.set("fecha", q.fecha);
  for (const id of q.barberos ?? []) params.append("barbero", id);
  const s = params.toString();
  return s ? `${base}?${s}` : base;
}

/** Primer nombre para la vista compacta ("Luis Cliente" → "Luis"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

export type DayOffKind = "NO_SHIFT" | "TIME_OFF";

/**
 * Barberos que no atienden un día local: sin turno ese día de la semana, o con días libres que cubren
 * todos sus turnos de ese día. Un bloqueo parcial no cuenta (todavía atiende ese día).
 */
export function professionalDayOff(
  date: string,
  timeZone: string,
  p: { weekdays: { weekday: number; startMinute: number; endMinute: number }[]; timeOff: Interval[] },
): DayOffKind | null {
  const shifts = p.weekdays.filter((s) => s.weekday === weekdayOf(date));
  if (shifts.length === 0) return "NO_SHIFT";
  const day = localDayBounds(date, timeZone);
  const blocks = p.timeOff.filter((o) => o.start < day.end && o.end > day.start);
  const covered = shifts.every((s) => {
    const start = zonedTimeToUtc(date, s.startMinute, timeZone);
    const end = zonedTimeToUtc(date, s.endMinute, timeZone);
    return coveredBy({ start, end }, blocks);
  });
  return covered ? "TIME_OFF" : null;
}

/** ¿Los bloques (posiblemente varios y contiguos) cubren todo el intervalo? */
function coveredBy(interval: Interval, blocks: Interval[]): boolean {
  let cursor = interval.start.getTime();
  const sorted = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime());
  for (const b of sorted) {
    if (b.start.getTime() > cursor) break;
    cursor = Math.max(cursor, b.end.getTime());
    if (cursor >= interval.end.getTime()) return true;
  }
  return cursor >= interval.end.getTime();
}
