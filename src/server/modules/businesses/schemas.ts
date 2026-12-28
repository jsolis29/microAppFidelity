import { z } from "zod";
import { BusinessCategory, MembershipRole } from "@/generated/prisma/enums";
import { emailSchema, passwordSchema, personNameSchema } from "@/server/modules/auth/schemas";
import { hexColor, optionalText, paginationSchema } from "@/server/lib/validation";

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Mínimo 3 caracteres.")
  .max(60, "Máximo 60 caracteres.")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Solo minúsculas, números y guiones.");

const timezones = new Set(Intl.supportedValuesOf("timeZone"));

export const businessProfileSchema = z.object({
  name: z.string().trim().min(2, "Escribe el nombre comercial.").max(80),
  legalName: optionalText(120),
  description: optionalText(500),
  category: z.enum(BusinessCategory).default("OTHER"),
  email: z.union([emailSchema, z.literal("")]).optional().transform((v) => v || undefined),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[+0-9 ()-]*$/, "Teléfono inválido.")
    .optional()
    .transform((v) => v || undefined),
  address: optionalText(200),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Código de país ISO de 2 letras."),
  timezone: z.string().refine((tz) => timezones.has(tz), "Zona horaria inválida."),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Código de moneda ISO de 3 letras."),
  primaryColor: hexColor,
  secondaryColor: hexColor,
});

export const createBusinessSchema = businessProfileSchema.extend({
  slug: slugSchema.optional(),
  ownerEmail: emailSchema,
  ownerName: personNameSchema.optional(),
});

/** Alta self-service de la prueba gratuita desde el landing (el dueño crea su negocio y entra directo). */
export const startTrialSchema = z.object({
  businessName: z.string().trim().min(2, "Escribe el nombre de tu negocio.").max(80),
  category: z.enum(BusinessCategory).default("OTHER"),
  ownerName: personNameSchema,
  email: emailSchema,
  password: passwordSchema,
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[+0-9 ()-]*$/, "Teléfono inválido.")
    .optional()
    .transform((v) => v || undefined),
  acceptTerms: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === "on" || v === "true")
    .refine((v) => v, "Debes aceptar los términos y la política de privacidad."),
});

export const updateBusinessSchema = businessProfileSchema.extend({
  slug: slugSchema.optional(), // solo SUPER_ADMIN puede cambiarlo
});

export const businessListQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]).optional(),
  category: z.enum(BusinessCategory).optional(),
  sort: z.enum(["created_desc", "created_asc", "name_asc"]).default("created_desc"),
});

export const statusChangeSchema = z.object({
  reason: optionalText(300),
});

/** Fecha (calendario del negocio) hasta la que dura la prueba, inclusive. */
export const trialEndSchema = z.object({
  trialEndsOn: z.string({ error: "Indica una fecha." }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida."),
});

export const annualPaymentSchema = z.object({
  /** Referencia o nota del pago (p. ej. número de SINPE). Solo queda en la auditoría. */
  note: optionalText(300),
});

export const purgeBusinessSchema = z.object({
  confirmSlug: z.string().trim(),
});

export const staffInviteSchema = z.object({
  email: emailSchema,
  role: z.enum(MembershipRole),
});

export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "negocio";
}
