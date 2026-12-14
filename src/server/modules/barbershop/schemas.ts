import { z } from "zod";
import { optionalText } from "@/server/lib/validation";
import { isValidServiceDuration, parsePriceToCents } from "./domain";

const nameSchema = z.string({ error: "Escribe el nombre." }).trim().min(1, "Escribe el nombre.").max(80, "Máximo 80 caracteres.");

const sortOrderSchema = z.coerce
  .number({ error: "Número inválido." })
  .int("Debe ser un número entero.")
  .min(0, "Mínimo 0.")
  .max(999, "Máximo 999.")
  .optional()
  .transform((v) => v ?? 0);

export const professionalSchema = z.object({
  name: nameSchema,
  sortOrder: sortOrderSchema,
});

export const catalogServiceSchema = z.object({
  name: nameSchema,
  description: optionalText(300, "Máximo 300 caracteres."),
  durationMinutes: z.coerce
    .number({ error: "Indica la duración en minutos." })
    .refine(isValidServiceDuration, "Entre 5 y 480 minutos, en múltiplos de 5."),
  price: z
    .union([z.string(), z.number()], { error: "Indica el precio." })
    .transform((v, ctx) => {
      const cents = parsePriceToCents(String(v));
      if (cents === null) {
        ctx.addIssue({ code: "custom", message: "Precio inválido. Usa solo números, con hasta 2 decimales (ej.: 7500)." });
        return z.NEVER;
      }
      return cents;
    }),
  sortOrder: sortOrderSchema,
});

export const activeSchema = z.object({
  active: z.union([z.boolean(), z.enum(["true", "false"])]).transform((v) => v === true || v === "true"),
});

export const appointmentsOverrideSchema = z.object({
  mode: z.enum(["auto", "on", "off"], { error: "Opción inválida." }),
});
