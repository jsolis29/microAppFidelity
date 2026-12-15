/**
 * Reglas puras (sin E/S) del módulo de barbería.
 */
import type { BusinessCategory } from "@/generated/prisma/enums";

export const SERVICE_MIN_MINUTES = 5;
export const SERVICE_MAX_MINUTES = 480;
export const SERVICE_MINUTES_STEP = 5;
/** Tope de precio (en centavos) para no acercarse al límite de INTEGER de PostgreSQL. */
export const SERVICE_MAX_PRICE_CENTS = 1_000_000_000;

/** Categorías con agenda y enlace para agendar por defecto. */
export const APPOINTMENT_CATEGORIES: readonly BusinessCategory[] = ["BARBERSHOP", "BEAUTY_SALON", "CAR_WASH"];

/**
 * ¿Está activo el módulo de citas para el negocio?
 * Sin anulación (null) se activa solo para negocios que atienden con cita; true/false (fijado por el super admin) manda.
 */
export function isAppointmentsEnabled(b: { category: BusinessCategory; appointmentsEnabled: boolean | null | undefined }): boolean {
  if (typeof b.appointmentsEnabled === "boolean") return b.appointmentsEnabled;
  return APPOINTMENT_CATEGORIES.includes(b.category);
}

export type AppointmentsOverride = "auto" | "on" | "off";

export function overrideToValue(mode: AppointmentsOverride): boolean | null {
  return mode === "auto" ? null : mode === "on";
}

export function valueToOverride(value: boolean | null | undefined): AppointmentsOverride {
  return typeof value === "boolean" ? (value ? "on" : "off") : "auto";
}

/**
 * Convierte un precio escrito por el usuario (unidades de la moneda) a centavos.
 * Acepta "12500", "12500.5", "12500,50" (un solo separador decimal, hasta 2 decimales).
 * No acepta separadores de miles para evitar ambigüedad ("12.500" ¿doce mil quinientos o doce coma cinco?).
 * Devuelve null si el texto no es un precio válido.
 */
export function parsePriceToCents(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, "");
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const units = Number(m[1]);
  const decimals = m[2] ? Number(m[2].padEnd(2, "0")) : 0;
  const cents = units * 100 + decimals;
  return cents <= SERVICE_MAX_PRICE_CENTS ? cents : null;
}

/** Valor por defecto del campo de precio en un formulario (inverso de parsePriceToCents). */
export function centsToPriceInput(cents: number): string {
  const units = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(units) : `${units}.${String(rest).padStart(2, "0")}`;
}

export function isValidServiceDuration(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    minutes >= SERVICE_MIN_MINUTES &&
    minutes <= SERVICE_MAX_MINUTES &&
    minutes % SERVICE_MINUTES_STEP === 0
  );
}
