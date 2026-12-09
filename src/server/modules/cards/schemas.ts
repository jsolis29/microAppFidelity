import { z } from "zod";
import { emailSchema, personNameSchema } from "@/server/modules/auth/schemas";
import { paginationSchema } from "@/server/lib/validation";

const checkbox = z
  .union([z.boolean(), z.literal("on"), z.literal("true")])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

export const joinProgramSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[+0-9 ()-]*$/, "Teléfono inválido.")
    .optional()
    .transform((v) => v || undefined),
  acceptTerms: checkbox.refine((v) => v, "Debes aceptar los términos y la política de privacidad."),
  marketingOptIn: checkbox,
});

export const customerListSchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.enum(["recent", "name", "stamps"]).default("recent"),
});
