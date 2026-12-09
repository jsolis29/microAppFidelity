import { es, type Dictionary } from "./es";

const dictionaries: Record<string, Dictionary> = { es };
export const DEFAULT_LOCALE = "es";

export function getDictionary(locale: string = DEFAULT_LOCALE): Dictionary {
  return dictionaries[locale] ?? es;
}

/** Diccionario activo (hoy solo español). */
export const t = getDictionary();

export function formatDate(d: Date | string | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }, timeZone?: string) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("es", { ...opts, timeZone }).format(new Date(d));
}

export function formatDateTime(d: Date | string | null | undefined, timeZone?: string) {
  return formatDate(d, { dateStyle: "medium", timeStyle: "short" }, timeZone);
}

export function formatNumber(n: number) {
  return new Intl.NumberFormat("es").format(n);
}
