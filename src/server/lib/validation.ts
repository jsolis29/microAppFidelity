import { z } from "zod";
import { fromZodError } from "./errors";

/** Valida la entrada en el backend; lanza AppError VALIDATION con errores por campo. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw fromZodError(r.error);
  return r.data;
}

export const uuidSchema = z.string().uuid("Identificador inválido.");

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function toPage<T>(items: T[], total: number, page: number, pageSize: number): Page<T> {
  return { items, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

/**
 * FormData → objeto plano (los campos vacíos se convierten en undefined). Los nombres de `keepEmpty` conservan la
 * cadena vacía, para los esquemas donde "vacío" (borrar) y "omitido" (no cambiar) significan cosas distintas.
 */
export function formToObject(form: FormData, { keepEmpty = [] }: { keepEmpty?: readonly string[] } = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of form.entries()) {
    if (k.startsWith("$ACTION")) continue;
    if (typeof v === "string") out[k] = v.trim() === "" && !keepEmpty.includes(k) ? undefined : v;
  }
  return out;
}

export const optionalText = (max: number, msg = "Texto demasiado largo.") =>
  z.string().trim().max(max, msg).optional().transform((v) => (v ? v : undefined));

export const hexColor = z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, "Color inválido (formato #RRGGBB).");
