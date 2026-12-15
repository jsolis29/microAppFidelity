import type { ConsentAction, ConsentChannel, ConsentSource } from "@/generated/prisma/enums";
import { es } from "@/i18n/es";
import { assertPermission, type CustomerActor, type StaffActor } from "@/server/auth/rbac";
import { switchToTenant, withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { audit, type AuditActor } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { currentConsent, whatsAppContactability } from "./consent-domain";
import { normalizePhone } from "./phone";
import { portalGrantWhatsAppSchema, staffWithdrawSchema } from "./schemas";

/**
 * Libro mayor de consentimiento (INC-07). Toda escritura pasa por recordConsentTx: inserta la fila (la tabla es
 * de solo inserción), mantiene `marketingOptIn` sincronizado con el canal GENERAL y deja auditoría (sin teléfono).
 */

export const WHATSAPP_TEXT_VERSION = es.consent.whatsappTextVersion;
export const GENERAL_TEXT_VERSION = es.consent.generalTextVersion;

export interface RecordConsentInput {
  businessId: string;
  profileId: string;
  channel: ConsentChannel;
  action: ConsentAction;
  source: ConsentSource;
  phoneE164?: string | null;
  textVersion?: string | null;
  note?: string | null;
  actor: AuditActor;
  ip?: string | null;
}

function actorColumns(actor: AuditActor) {
  if (actor.kind === "staff") return { actorType: "USER" as const, actorId: actor.userId };
  if (actor.kind === "customer") return { actorType: "CUSTOMER" as const, actorId: actor.customerId };
  return { actorType: "SYSTEM" as const, actorId: null };
}

export async function recordConsentTx(tx: Tx, input: RecordConsentInput) {
  const record = await tx.consentRecord.create({
    data: {
      businessId: input.businessId,
      profileId: input.profileId,
      channel: input.channel,
      action: input.action,
      source: input.source,
      phoneE164: input.channel === "WHATSAPP" && input.action === "GRANTED" ? (input.phoneE164 ?? null) : null,
      textVersion: input.textVersion ?? null,
      note: input.note ?? null,
      ip: input.ip ?? null,
      ...actorColumns(input.actor),
    },
  });
  if (input.channel === "GENERAL") {
    await tx.customerBusinessProfile.update({ where: { id: input.profileId }, data: { marketingOptIn: input.action === "GRANTED" } });
  }
  await audit(tx, input.actor, {
    businessId: input.businessId,
    action: input.action === "GRANTED" ? "consent.granted" : "consent.withdrawn",
    entityType: "customer_profile",
    entityId: input.profileId,
    metadata: { channel: input.channel, source: input.source },
    ip: input.ip,
  });
  return record;
}

export async function consentRecordsTx(tx: Tx, profileId: string) {
  return tx.consentRecord.findMany({ where: { profileId }, orderBy: [{ createdAt: "asc" }, { seq: "asc" }] });
}

/** Serializa los cambios de consentimiento de un perfil (dos pestañas, personal y cliente a la vez). */
async function lockProfileTx(tx: Tx, businessId: string, profileId: string) {
  const rows = await tx.$queryRaw<{ id: string; phone_e164: string | null; anonymized_at: Date | null }[]>`
    SELECT id, phone_e164, anonymized_at FROM customer_business_profiles
     WHERE id = ${profileId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/**
 * Registra un cambio de teléfono del perfil. Si había consentimiento WhatsApp para OTRO número, se retira
 * (PRO-RN-24: no se traslada al número nuevo; el cliente debe aceptar de nuevo).
 */
export async function setProfilePhoneTx(
  tx: Tx,
  input: { businessId: string; profileId: string; phone: string | null; phoneE164: string | null; actor: AuditActor; ip?: string | null },
) {
  await tx.customerBusinessProfile.update({ where: { id: input.profileId }, data: { phone: input.phone, phoneE164: input.phoneE164 } });
  const wa = currentConsent(await consentRecordsTx(tx, input.profileId), "WHATSAPP");
  if (wa.status === "GRANTED" && wa.phoneE164 !== input.phoneE164) {
    await recordConsentTx(tx, { ...input, channel: "WHATSAPP", action: "WITHDRAWN", source: "PHONE_CHANGED" });
  }
}

/**
 * Consentimientos marcados en el formulario de alta. Solo con una sesión de confianza (cliente nuevo o su
 * propia sesión): quien escribe un correo ajeno no puede dar consentimiento en nombre de otro.
 * Una casilla sin marcar NO retira nada; una baja anterior solo se revierte marcando de nuevo (PRO-RN-23).
 */
export async function applySignupConsentsTx(
  tx: Tx,
  input: {
    businessId: string;
    profileId: string;
    marketingOptIn: boolean;
    whatsappOptIn: boolean;
    phoneE164: string | null;
    actor: AuditActor;
    ip?: string | null;
  },
) {
  if (!input.marketingOptIn && !input.whatsappOptIn) return;
  const records = await consentRecordsTx(tx, input.profileId);
  const base = { businessId: input.businessId, profileId: input.profileId, action: "GRANTED" as const, source: "SIGNUP_FORM" as const, actor: input.actor, ip: input.ip };
  if (input.marketingOptIn && currentConsent(records, "GENERAL").status !== "GRANTED") {
    await recordConsentTx(tx, { ...base, channel: "GENERAL", textVersion: GENERAL_TEXT_VERSION });
  }
  if (input.whatsappOptIn) {
    if (!input.phoneE164) throw new AppError("VALIDATION", es.consent.phoneRequired, { phone: [es.consent.phoneRequired] });
    const wa = currentConsent(records, "WHATSAPP");
    if (wa.status !== "GRANTED" || wa.phoneE164 !== input.phoneE164) {
      await recordConsentTx(tx, { ...base, channel: "WHATSAPP", phoneE164: input.phoneE164, textVersion: WHATSAPP_TEXT_VERSION });
    }
  }
}

/** Normaliza el teléfono para un consentimiento WhatsApp; error de validación en el campo `phone` si no sirve. */
export function requireWhatsAppPhone(raw: string | undefined, country: string): string {
  if (!raw) throw new AppError("VALIDATION", es.consent.phoneRequired, { phone: [es.consent.phoneRequired] });
  const n = normalizePhone(raw, country);
  if (!n.ok) throw new AppError("VALIDATION", es.consent.phoneInvalid, { phone: [es.consent.phoneInvalid] });
  return n.e164;
}

// ───────────────────────── Portal del cliente ("Mis tarjetas") ─────────────────────────

export interface MyWhatsAppConsent {
  profileId: string;
  businessName: string;
  status: "GRANTED" | "WITHDRAWN" | "NONE";
  /** Número consentido (si está vigente) o el teléfono del perfil. */
  phone: string | null;
  contactable: boolean;
  phoneChanged: boolean;
}

/** Estado WhatsApp del cliente en cada negocio donde tiene perfil (sin anonimizar). */
export async function listMyWhatsAppConsents(customer: CustomerActor): Promise<MyWhatsAppConsent[]> {
  return withPlatform(async (tx) => {
    const profiles = await tx.customerBusinessProfile.findMany({
      where: { customerId: customer.customerId, anonymizedAt: null },
      select: {
        id: true,
        phone: true,
        phoneE164: true,
        anonymizedAt: true,
        business: { select: { name: true } },
        consents: { where: { channel: "WHATSAPP" }, orderBy: [{ createdAt: "asc" }, { seq: "asc" }] },
      },
      orderBy: { createdAt: "asc" },
    });
    return profiles.map((p) => {
      const c = currentConsent(p.consents, "WHATSAPP");
      const decision = whatsAppContactability(p, p.consents);
      return {
        profileId: p.id,
        businessName: p.business.name,
        status: c.status,
        phone: c.phoneE164 ?? p.phoneE164 ?? p.phone,
        contactable: decision.ok,
        phoneChanged: !decision.ok && decision.reason === "PHONE_CHANGED",
      };
    });
  });
}

/** Busca el perfil del propio cliente (el id viene del navegador: si no es suyo, NOT_FOUND) y fija el tenant. */
async function myProfileTx(tx: Tx, customer: CustomerActor, profileId: unknown) {
  const id = parseInput(uuidSchema, profileId);
  const p = await tx.customerBusinessProfile.findFirst({
    where: { id, customerId: customer.customerId, anonymizedAt: null },
    select: { id: true, businessId: true, business: { select: { country: true } } },
  });
  if (!p) throw errors.notFound("El negocio");
  await switchToTenant(tx, p.businessId);
  const locked = await lockProfileTx(tx, p.businessId, p.id);
  if (!locked || locked.anonymized_at) throw errors.notFound("El negocio");
  return { ...p, phoneE164: locked.phone_e164 };
}

/** Retiro desde "Mis tarjetas" (CA-PRO-12): un toque, sin motivo, efecto inmediato. Idempotente. */
export async function withdrawMyWhatsAppConsent(customer: CustomerActor, profileId: unknown, ctx: RequestContext) {
  return withPlatform(async (tx) => {
    const p = await myProfileTx(tx, customer, profileId);
    if (currentConsent(await consentRecordsTx(tx, p.id), "WHATSAPP").status !== "GRANTED") return { changed: false };
    await recordConsentTx(tx, { businessId: p.businessId, profileId: p.id, channel: "WHATSAPP", action: "WITHDRAWN", source: "CUSTOMER_PORTAL", actor: customer, ip: ctx.ip });
    return { changed: true };
  });
}

/** Alta (o re-alta) desde "Mis tarjetas" con el número: si cambió, se actualiza el teléfono del perfil. */
export async function grantMyWhatsAppConsent(customer: CustomerActor, profileId: unknown, input: unknown, ctx: RequestContext) {
  const data = parseInput(portalGrantWhatsAppSchema, input);
  return withPlatform(async (tx) => {
    const p = await myProfileTx(tx, customer, profileId);
    const e164 = requireWhatsAppPhone(data.phone, p.business.country);
    if (p.phoneE164 !== e164) {
      await setProfilePhoneTx(tx, { businessId: p.businessId, profileId: p.id, phone: data.phone!, phoneE164: e164, actor: customer, ip: ctx.ip });
    }
    const wa = currentConsent(await consentRecordsTx(tx, p.id), "WHATSAPP");
    if (wa.status === "GRANTED" && wa.phoneE164 === e164) return { changed: false };
    await recordConsentTx(tx, {
      businessId: p.businessId,
      profileId: p.id,
      channel: "WHATSAPP",
      action: "GRANTED",
      source: "CUSTOMER_PORTAL",
      phoneE164: e164,
      textVersion: WHATSAPP_TEXT_VERSION,
      actor: customer,
      ip: ctx.ip,
    });
    return { changed: true };
  });
}

// ───────────────────────── Panel del negocio ─────────────────────────

/** Estado e historial completo (PRO-15): OWNER y MANAGER. */
export async function getConsentOverview(actor: StaffActor, businessId: string, profileId: string) {
  assertPermission(actor, "consent:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    const profile = await tx.customerBusinessProfile.findFirst({
      where: { id, businessId },
      select: { id: true, phoneE164: true, anonymizedAt: true },
    });
    if (!profile) throw errors.notFound("El cliente");
    const records = await consentRecordsTx(tx, id);
    const staffIds = [...new Set(records.filter((r) => r.actorType === "USER" && r.actorId).map((r) => r.actorId!))];
    const users = staffIds.length ? await tx.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      phoneE164: profile.phoneE164,
      general: currentConsent(records, "GENERAL"),
      whatsapp: currentConsent(records, "WHATSAPP"),
      contactability: whatsAppContactability(profile, records),
      history: records
        .map((r) => ({
          id: r.id,
          channel: r.channel,
          action: r.action,
          source: r.source,
          phoneE164: r.phoneE164,
          textVersion: r.textVersion,
          note: r.note,
          actorType: r.actorType,
          actorName: r.actorType === "USER" ? (names.get(r.actorId!) ?? null) : null,
          createdAt: r.createdAt,
        }))
        .reverse(),
    };
  });
}

/** "Registrar baja" (PRO-13): cualquier rol del negocio, a pedido del cliente. El personal nunca da altas (D5). */
export async function staffWithdrawConsent(actor: StaffActor, businessId: string, profileId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "consent:withdraw", businessId);
  const id = parseInput(uuidSchema, profileId);
  const data = parseInput(staffWithdrawSchema, input);
  return withTenant(businessId, async (tx) => {
    const locked = await lockProfileTx(tx, businessId, id);
    if (!locked) throw errors.notFound("El cliente");
    if (currentConsent(await consentRecordsTx(tx, id), data.channel).status !== "GRANTED") return { changed: false };
    await recordConsentTx(tx, { businessId, profileId: id, channel: data.channel, action: "WITHDRAWN", source: "STAFF", note: data.note, actor, ip: ctx.ip });
    return { changed: true };
  });
}

/** Anonimización: baja de todos los canales (PRO-RN-27). Se registra siempre, como constancia de la solicitud. */
export async function withdrawAllForAnonymizationTx(tx: Tx, input: { businessId: string; profileId: string; actor: AuditActor; ip?: string | null }) {
  for (const channel of ["GENERAL", "WHATSAPP"] as const) {
    await recordConsentTx(tx, { ...input, channel, action: "WITHDRAWN", source: "ANONYMIZATION" });
  }
  // Supresión (Ley 8968, revisión PO B-1): se borran número consentido, IP y nota de TODAS las filas del perfil.
  // Es la única actualización que admite el trigger, y solo con el perfil ya anonimizado (llamar después de marcarlo).
  await tx.consentRecord.updateMany({
    where: { profileId: input.profileId, businessId: input.businessId, redactedAt: null },
    data: { phoneE164: null, ip: null, note: null, redactedAt: new Date() },
  });
}
