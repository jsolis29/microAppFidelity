import { z } from "zod";
import { PASSWORD_MIN_LENGTH } from "@/server/auth/password";

export const emailSchema = z
  .string({ error: "El correo es obligatorio." })
  .trim()
  .toLowerCase()
  .max(254, "El correo es demasiado largo.")
  .email("Correo electrónico inválido.");

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`)
  .max(200, "La contraseña es demasiado larga.");

export const personNameSchema = z.string().trim().min(2, "Escribe tu nombre.").max(100, "Nombre demasiado largo.");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Escribe tu contraseña.").max(200),
});

export const requestResetSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({ token: z.string().min(10).max(100), password: passwordSchema, confirm: z.string() })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Las contraseñas no coinciden." });

export const acceptInvitationSchema = z.object({
  token: z.string().min(10).max(100),
  name: personNameSchema.optional(),
  password: z.string().min(1, "Escribe una contraseña.").max(200),
});
