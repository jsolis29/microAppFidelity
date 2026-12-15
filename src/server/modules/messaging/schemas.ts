import { z } from "zod";
import { es } from "@/i18n/es";
import { normalizeTemplate, TEMPLATE_MAX } from "./composer-domain";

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

// ───────────────────────── Segmentos (INC-09) ─────────────────────────

const se = es.segments.errors;

/** Entero de formulario: vacío = valor por defecto del PO. */
const intParam = (min: number, max: number, def: number, message: string) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number({ message }).int(message).min(min, message).max(max, message).default(def),
  );

const days = (def: number) => intParam(1, 730, def, se.days);
const minDays = (def: number) => intParam(1, 365, def, se.minDays);
const daysCoverMin = (v: { minDays: number; days: number }) => v.minDays <= v.days;
const daysCoverMinIssue = { message: se.minDaysOverDays, path: ["minDays"] };

/**
 * Segmento + parámetros (PO §2.3). Defaults: FREQUENT F=3 D=90; NEW D=30; INACTIVE D=45; MIN_VISITS N=5 D=180;
 * NEAR_REWARD K=2. Cumpleaños es P2 (no existe todavía).
 */
export const segmentInputSchema = z.discriminatedUnion(
  "segment",
  [
    z.object({ segment: z.literal("ALL") }),
    z.object({ segment: z.literal("FREQUENT"), minDays: minDays(3), days: days(90) }).refine(daysCoverMin, daysCoverMinIssue),
    z.object({ segment: z.literal("NEW"), days: days(30) }),
    z.object({ segment: z.literal("INACTIVE"), days: days(45) }),
    z.object({ segment: z.literal("MIN_VISITS"), minDays: minDays(5), days: days(180) }).refine(daysCoverMin, daysCoverMinIssue),
    z.object({ segment: z.literal("NEAR_REWARD"), maxMissing: intParam(1, 50, 2, se.maxMissing) }),
    z.object({ segment: z.literal("REWARD_AVAILABLE") }),
  ],
  { error: () => ({ message: se.segmentInvalid }) },
);

// ───────────────────────── Lista "no contactar" (INC-09) ─────────────────────────

export const CONTACT_EXCLUSION_REASONS = ["CUSTOMER_REQUEST", "REPLIED_STOP", "COMPLAINT", "WRONG_NUMBER", "OTHER"] as const;

const reasonSchema = z.enum(CONTACT_EXCLUSION_REASONS, { error: () => ({ message: es.exclusions.errors.reasonRequired }) });

/** Alta manual desde la lista: el número se normaliza a E.164 con el país del negocio en el servicio. */
export const addExclusionSchema = z.object({
  phone: phoneInputSchema.refine((v) => !!v, es.exclusions.errors.phoneRequired),
  reason: reasonSchema,
});

/** Alta rápida desde la ficha del cliente: usa el teléfono del perfil. */
export const addProfileExclusionSchema = z.object({ reason: reasonSchema.default("CUSTOMER_REQUEST") });

// ───────────────────────── Campañas (INC-10) ─────────────────────────

const ce = es.campaigns.errors;

/**
 * Mensaje de la campaña (plantilla con variables). Se normaliza (saltos de línea, sin caracteres de control) antes de
 * medirlo. Las variables, el pie y el largo renderizado se validan en el servicio con `validateTemplate`.
 */
export const campaignMessageSchema = z.object({
  messageTemplate: z
    .string({ error: () => ({ message: ce.empty }) })
    .transform(normalizeTemplate)
    .pipe(z.string().min(1, ce.empty).max(TEMPLATE_MAX, ce.templateTooLong)),
});
