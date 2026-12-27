import { z } from "zod";
import { emailSchema, personNameSchema } from "@/server/modules/auth/schemas";
import { es } from "@/i18n/es";
import { cedulaSchema } from "@/server/lib/cedula";
import { paginationSchema } from "@/server/lib/validation";
import { phoneInputSchema } from "@/server/modules/messaging/schemas";

const checkbox = z
  .union([z.boolean(), z.literal("on"), z.literal("true")])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

export const joinProgramSchema = z
  .object({
    name: personNameSchema,
    cedula: cedulaSchema,
    email: emailSchema,
    phone: phoneInputSchema,
    acceptTerms: checkbox.refine((v) => v, "Debes aceptar los términos y la política de privacidad."),
    /** Opt-in genérico "novedades" (canal GENERAL). */
    marketingOptIn: checkbox,
    /** Consentimiento WhatsApp: casilla separada y desmarcada; exige el teléfono (PRO-RN-20, CA-PRO-11). */
    whatsappOptIn: checkbox,
  })
  .superRefine((d, ctx) => {
    if (d.whatsappOptIn && !d.phone) ctx.addIssue({ code: "custom", path: ["phone"], message: es.consent.phoneRequired });
  });

export const customerListSchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.enum(["recent", "name", "stamps"]).default("recent"),
});

/** El negocio corrige el nombre de un cliente (solo en su negocio). */
export const customerNameSchema = z.object({
  name: z.string().trim().min(2, "Escribe el nombre del cliente.").max(100, "Nombre demasiado largo."),
});
