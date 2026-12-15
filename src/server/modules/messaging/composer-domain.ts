/**
 * Compositor de mensajes de campaña (INC-10: PRO-06, PRO-07, PRO-RN-08 a 13, CA-PRO-05). Puro y sin E/S: lo usan el
 * servicio (validar al guardar y, en INC-11, renderizar cada destinatario) y el navegador (vista previa en vivo).
 *
 * - Variables permitidas: {nombre_cliente}, {nombre_negocio}, {nombre_promocion}, {fecha_vencimiento}, {beneficio}.
 *   Cualquier otra `{...}` o una llave suelta es un error: nunca sale un "Hola {nombre}" literal.
 * - Se reemplaza en UNA pasada: si un valor contiene "{beneficio}", no se vuelve a expandir.
 * - Siempre se agrega el pie de baja fijo (PRO-RN-11), separado por una línea en blanco.
 * - Largo máximo: 600 caracteres renderizados con el pie (PRO-RN-10), contados en unidades UTF-16 (`String.length`,
 *   lo mismo que cuenta `maxlength` del navegador; un emoji suele contar 2). Es conservador para el enlace de wa.me.
 * - Peor caso: al guardar, el largo se valida con un {nombre_cliente} de 40 caracteres (el máximo que deja
 *   `firstName`). Los demás valores son fijos AL GUARDAR, pero pueden cambiar después (extender o quitar `endsAt`,
 *   renombrar el negocio): por eso el borrador se revalida con el contexto actual al listarlo y al preparar el envío
 *   (`revalidateCampaignDraftTx` en campaigns.ts). Con esa revalidación ningún destinatario real pasa de 600.
 */
import { es } from "@/i18n/es";
import { utcToZoned } from "@/server/modules/barbershop/scheduling";
import { isE164 } from "./phone";
import { FIRST_NAME_MAX, firstName } from "./segments-domain";

export const MESSAGE_VARIABLES = ["nombre_cliente", "nombre_negocio", "nombre_promocion", "fecha_vencimiento", "beneficio"] as const;
export type MessageVariable = (typeof MESSAGE_VARIABLES)[number];

/** Largo máximo del mensaje renderizado, con el pie de baja (PRO-RN-10). */
export const MESSAGE_MAX = 600;
/** Largo máximo de la plantilla guardada (CHECK `campaigns_template_chk`). */
export const TEMPLATE_MAX = 600;

/** Valores de las variables. `customerName` puede ser el nombre completo: se reduce al primer nombre (PRO-RN-13). */
export interface MessageContext {
  customerName: string;
  businessName: string;
  promotionName: string;
  /** Etiqueta del beneficio (`benefitLabel` de promociones). */
  benefit: string;
  /** Último día de vigencia ya formateado (`expiryLabel`), o null si la promoción no vence. */
  expiryLabel: string | null;
}
/** Lo que se conoce al guardar un borrador (el cliente varía por destinatario). */
export type PromotionMessageContext = Omit<MessageContext, "customerName">;

export type ComposerProblem =
  | { code: "EMPTY" }
  | { code: "UNKNOWN_VARIABLE"; variable: string }
  | { code: "UNBALANCED_BRACES" }
  | { code: "VARIABLES_ONLY" }
  | { code: "NO_END_DATE" }
  | { code: "TOO_LONG"; length: number };

export type RenderResult = { ok: true; text: string } | { ok: false; problem: ComposerProblem };

const TOKEN = /\{([^{}]*)\}/g;
const ALLOWED = new Set<string>(MESSAGE_VARIABLES);

/**
 * Plantilla tal como se guarda: saltos de línea `\n`, sin caracteres de control (salvo el salto de línea y el
 * tabulador) y sin espacios al principio ni al final.
 */
export function normalizeTemplate(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\n\t])\p{Cc}/gu, "")
    .trim();
}

/** Valor de una variable que no es el nombre: una sola línea, sin caracteres de control. */
export function cleanValue(v: string): string {
  return v
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Variables usadas en la plantilla (las conocidas, sin repetir). */
export function usedVariables(template: string): MessageVariable[] {
  const found = new Set<MessageVariable>();
  for (const m of template.matchAll(TOKEN)) if (ALLOWED.has(m[1]!)) found.add(m[1] as MessageVariable);
  return [...found];
}

/** Problemas de forma de la plantilla (sin el largo). El orden es el de la tabla de errores de PRO-07. */
export function checkTemplate(template: string, opts: { hasEndDate: boolean }): ComposerProblem | null {
  if (template.trim().length === 0) return { code: "EMPTY" };
  for (const m of template.matchAll(TOKEN)) {
    if (!ALLOWED.has(m[1]!)) return { code: "UNKNOWN_VARIABLE", variable: m[0] };
  }
  const rest = template.replace(TOKEN, "");
  if (/[{}]/.test(rest)) return { code: "UNBALANCED_BRACES" };
  if (!/[\p{L}\p{N}]/u.test(rest)) return { code: "VARIABLES_ONLY" };
  if (!opts.hasEndDate && usedVariables(template).includes("fecha_vencimiento")) return { code: "NO_END_DATE" };
  return null;
}

/** Pie fijo de baja (PRO-RN-11, modo manual). */
export function messageFooter(businessName: string): string {
  return es.campaigns.footer.replace("{nombre_negocio}", cleanValue(businessName));
}

/** {nombre_cliente}: primer nombre, sin caracteres de control, máx. 40 (PRO-RN-13). Vacío → "cliente". */
export function customerFirstName(displayName: string): string {
  return firstName(displayName) || es.campaigns.emptyClientName;
}

/** Mensaje final = plantilla con las variables reemplazadas + línea en blanco + pie de baja. */
export function renderMessage(template: string, ctx: MessageContext): RenderResult {
  const problem = checkTemplate(template, { hasEndDate: ctx.expiryLabel !== null });
  if (problem) return { ok: false, problem };
  const values: Record<MessageVariable, string> = {
    nombre_cliente: customerFirstName(ctx.customerName),
    nombre_negocio: cleanValue(ctx.businessName),
    nombre_promocion: cleanValue(ctx.promotionName),
    fecha_vencimiento: ctx.expiryLabel ?? "",
    beneficio: cleanValue(ctx.benefit),
  };
  const body = template.replace(TOKEN, (_, name: string) => values[name as MessageVariable]);
  const text = `${body.trim()}\n\n${messageFooter(ctx.businessName)}`;
  if (text.length > MESSAGE_MAX) return { ok: false, problem: { code: "TOO_LONG", length: text.length } };
  return { ok: true, text };
}

/** Nombre de cliente del peor caso: el más largo que puede dejar `firstName`. */
export const WORST_CASE_CUSTOMER_NAME = "M".repeat(FIRST_NAME_MAX);

/** Largo del mensaje con el nombre de cliente más largo posible (null si la plantilla tiene otro problema). */
export function worstCaseLength(template: string, ctx: PromotionMessageContext): number | null {
  const problem = checkTemplate(template, { hasEndDate: ctx.expiryLabel !== null });
  if (problem) return null;
  const r = renderMessage(template, { ...ctx, customerName: WORST_CASE_CUSTOMER_NAME });
  return r.ok ? r.text.length : r.problem.code === "TOO_LONG" ? r.problem.length : null;
}

/** Validación al guardar: forma + largo en el peor caso. */
export function validateTemplate(template: string, ctx: PromotionMessageContext): ComposerProblem | null {
  const r = renderMessage(template, { ...ctx, customerName: WORST_CASE_CUSTOMER_NAME });
  return r.ok ? null : r.problem;
}

/** Mensaje en español para la UI y los errores de campo. */
export function composerProblemMessage(p: ComposerProblem): string {
  const e = es.campaigns.errors;
  switch (p.code) {
    case "EMPTY":
      return e.empty;
    case "UNKNOWN_VARIABLE":
      return e.unknownVariable.replace("{x}", p.variable);
    case "UNBALANCED_BRACES":
      return e.braces;
    case "VARIABLES_ONLY":
      return e.variablesOnly;
    case "NO_END_DATE":
      return e.noEndDate;
    case "TOO_LONG":
      return e.tooLong.replace("{n}", String(p.length)).replace("{max}", String(MESSAGE_MAX));
  }
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * {fecha_vencimiento}: último día de vigencia como "d 'de' MMMM" en la zona del negocio. `endsAt` es exclusivo (00:00
 * local del día siguiente al último), así que se muestra el día anterior: fin 2026-12-25T00:00 local → "24 de diciembre".
 */
export function expiryLabel(endsAt: Date | null, timezone: string): string | null {
  if (endsAt === null) return null;
  const [, m, d] = utcToZoned(new Date(endsAt.getTime() - 1), timezone).date.split("-").map(Number);
  return `${d} de ${MONTHS[m! - 1]}`;
}

/** Enlace de wa.me con el mensaje (PRO-RN-13, CA-PRO-14): `https://wa.me/50688881234?text=…`. */
export function waMeUrl(phoneE164: string, text: string): string {
  if (!isE164(phoneE164)) throw new RangeError("Número inválido: se espera E.164.");
  return `https://wa.me/${phoneE164.slice(1)}?text=${encodeURIComponent(text)}`;
}
