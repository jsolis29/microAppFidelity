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

/**
 * Monto en centavos con la moneda del negocio (₡ para CRC). Sin decimales si el monto es entero.
 * Se usa "es-CR" para que el símbolo vaya delante (₡7500) como se acostumbra en Costa Rica.
 */
/** Símbolo corto de la moneda (₡ para CRC, $ para USD); el código ISO si el runtime no lo conoce. */
export function currencySymbol(currency: string) {
  try {
    const part = new Intl.NumberFormat("es-CR", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? currency;
  } catch {
    return currency;
  }
}

export function formatMoney(cents: number, currency: string) {
  const whole = cents % 100 === 0;
  try {
    return new Intl.NumberFormat("es-CR", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `${formatNumber(cents / 100)} ${currency}`;
  }
}
