/**
 * Cédula del cliente: identificador primario de cara al negocio (único por negocio).
 *
 * Tipos aceptados (Costa Rica):
 *  - Cédula física: 9 dígitos, sin cero inicial (p. ej. 114890565).
 *  - DIMEX (extranjeros residentes): 11 o 12 dígitos.
 *
 * No se aceptan cédula jurídica (10) ni pasaporte: son otra decisión de producto.
 * Se guarda siempre la forma canónica (solo dígitos); la validación es de formato, no de dígito verificador.
 */
import { z } from "zod";

/** Solo dígitos, descartando guiones, espacios y cualquier otro separador. */
export function digitsOf(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** ¿Es una cédula física (9) o DIMEX (11-12) bien formada? Recibe la forma canónica (solo dígitos). */
export function isValidCedula(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  if (digits.length === 9) return digits[0] !== "0"; // física: nunca empieza en cero
  return digits.length === 11 || digits.length === 12; // DIMEX
}

/** Forma canónica (solo dígitos) si es válida; null si no. */
export function normalizeCedula(raw: string): string | null {
  const digits = digitsOf(raw);
  return isValidCedula(digits) ? digits : null;
}

const CEDULA_INVALID = "Cédula inválida: usa cédula física (9 dígitos) o DIMEX (11 o 12 dígitos).";

/** Campo de cédula obligatorio: normaliza a solo dígitos y valida el formato. */
export const cedulaSchema = z
  .string({ error: "Escribe la cédula." })
  .trim()
  .min(1, "Escribe la cédula.")
  .transform(digitsOf)
  .refine(isValidCedula, CEDULA_INVALID);
