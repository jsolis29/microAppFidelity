import { z } from "zod";
import { es } from "@/i18n/es";

const checkbox = z
  .union([z.boolean(), z.literal("on"), z.literal("true")])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

export const phoneInputSchema = z
  .string()
  .trim()
  .max(30)
  .regex(/^[+0-9 ()-]*$/, "Teléfono inválido.")
  .optional()
  .transform((v) => v || undefined);

/** Alta desde "Mis tarjetas": la casilla y el número son obligatorios (el texto aceptado queda versionado). */
export const portalGrantWhatsAppSchema = z.object({
  phone: phoneInputSchema.refine((v) => !!v, es.consent.phoneRequired),
  accept: checkbox.refine((v) => v, "Marca la casilla para aceptar."),
});

/** Baja registrada por el personal (PRO-13). Nunca un alta (decisión D5). */
export const staffWithdrawSchema = z.object({
  channel: z.enum(["WHATSAPP", "GENERAL"]).default("WHATSAPP"),
  note: z
    .string()
    .trim()
    .max(200, "Máximo 200 caracteres.")
    .optional()
    .transform((v) => v || undefined),
});
