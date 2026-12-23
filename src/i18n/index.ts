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

/**
 * "Corte · 30 min · ₡7 500" para elegir un servicio. El precio es opcional: sin precio (p. ej. una sesión de un paquete
 * ya pagado) no se muestra.
 */
export function serviceOptionLabel(s: { name: string; durationMinutes: number; priceCents: number | null }, currency: string) {
  const parts = [s.name, `${s.durationMinutes} ${es.barbershop.minutes}`];
  if (s.priceCents !== null) parts.push(formatMoney(s.priceCents, currency));
  return parts.join(" · ");
}
