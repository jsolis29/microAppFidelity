import { z } from "zod";
import { optionalText } from "@/server/lib/validation";

const optionalPositiveInt = (max: number) =>
  z
    .union([z.coerce.number().int().min(1, "Debe ser mayor que 0.").max(max, `Máximo ${max}.`), z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));

const optionalDate = z
  .union([z.coerce.date(), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v === "" || v === undefined || v === null ? null : v))
  .refine((v) => v === null || !Number.isNaN(v.getTime()), "Fecha inválida.");

export const programSchema = z
  .object({
    name: z.string().trim().min(2, "Escribe un nombre.").max(60),
    description: optionalText(300),
    stampIcon: z.string().trim().min(1).max(8, "Usa un emoji o símbolo corto.").default("★"),
    stampsRequired: z.coerce.number().int().min(1, "Mínimo 1 sello.").max(50, "Máximo 50 sellos."),
    rewardDescription: z.string().trim().min(2, "Describe la recompensa.").max(120),
    terms: optionalText(2000),
    startsAt: optionalDate,
    endsAt: optionalDate,
    status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]).default("DRAFT"),
    maxCards: optionalPositiveInt(1_000_000),
    afterRedeem: z.enum(["RESET_CYCLE", "NEW_CARD"]).default("RESET_CYCLE"),
    maxStampsPerDay: optionalPositiveInt(50),
    cardExpiryDays: optionalPositiveInt(3650),
    rewardExpiryDays: optionalPositiveInt(3650),
  })
  .refine((d) => !d.endsAt || !d.startsAt || d.endsAt > d.startsAt, {
    path: ["endsAt"],
    message: "La fecha de fin debe ser posterior al inicio.",
  });

export type ProgramInput = z.infer<typeof programSchema>;
