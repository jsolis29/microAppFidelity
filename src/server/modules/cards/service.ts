import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { generateCardCode, normalizeCardCode } from "@/server/auth/crypto";
import { env } from "@/server/env";
import { assertPermission, type CustomerActor, type StaffActor } from "@/server/auth/rbac";
import { cedulaSchema, digitsOf } from "@/server/lib/cedula";
import { createSession, revokeUnverifiedCustomerSessions } from "@/server/auth/session-store";
import { switchToTenant, withPlatform, withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import { ipKey } from "@/server/lib/client-ip";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, toPage, uuidSchema } from "@/server/lib/validation";
import { sendCustomerLoginLink } from "@/server/modules/auth/service";
import { emailSchema, personNameSchema } from "@/server/modules/auth/schemas";
import { addDays, programAvailability, STAMP_DENIAL_MESSAGE } from "@/server/modules/loyalty/domain";
import { applySignupConsentsTx, consentRecordsTx, requireWhatsAppPhone, setProfilePhoneTx, withdrawAllForAnonymizationTx } from "@/server/modules/messaging/consent";
import { campaignMessagesForProfileTx, redactCampaignRecipientsForAnonymizationTx } from "@/server/modules/messaging/campaign-send";
import { waMeUrl } from "@/server/modules/messaging/composer-domain";
import { normalizePhone } from "@/server/modules/messaging/phone";
import { getPlatformSettings } from "@/server/modules/platform/service";
import { getPublicProgram } from "@/server/modules/programs/service";
import { customerListSchema, customerNameSchema, joinProgramSchema } from "./schemas";
import { enqueueWalletSync } from "@/server/wallet/outbox";

export type JoinResult =
  | { status: "SESSION_CREATED"; cardId: string; session: { token: string; expiresAt: Date } }
  | { status: "CARD_ISSUED"; cardId: string }
  /** whatsappPending: marcó la casilla de WhatsApp, pero sin sesión propia no se registró (debe aceptar en Mis tarjetas). */
  | { status: "CHECK_EMAIL"; whatsappPending: boolean };

export const CEDULA_TAKEN_MSG = "Esa cédula ya está registrada con otro cliente en este negocio.";

/** Traduce la colisión del índice único parcial de cédula (por negocio) a un error de validación del campo. */
export function rethrowCedulaTaken(err: unknown): never {
  if (isUniqueViolation(err, "cedula")) throw new AppError("VALIDATION", CEDULA_TAKEN_MSG, { cedula: [CEDULA_TAKEN_MSG] });
  throw err;
}

const EMAIL_TAKEN_MSG = "Ese correo ya pertenece a otro cliente.";

/** Traduce la colisión del correo único (cuenta global) a un error de validación del campo. */
function rethrowEmailTaken(err: unknown): never {
  if (isUniqueViolation(err, "email")) throw new AppError("VALIDATION", EMAIL_TAKEN_MSG, { email: [EMAIL_TAKEN_MSG] });
  throw err;
}

/** Crea una tarjeta ACTIVA con código único (reintenta ante la improbable colisión). */
export async function issueCardTx(
  tx: Tx,
  input: { businessId: string; programId: string; profileId: string; cardExpiryDays: number | null },
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await tx.loyaltyCard.create({
        data: {
          businessId: input.businessId,
          programId: input.programId,
          profileId: input.profileId,
          publicCode: generateCardCode(),
          expiresAt: addDays(new Date(), input.cardExpiryDays),
        },
      });
    } catch (err) {
      if (attempt < 2 && isUniqueViolation(err, "public_code")) continue;
      throw err;
    }
  }
}

/**
 * Alta del cliente en un programa desde la página pública (QR del negocio).
 *
 * Seguridad (sin contraseña):
 *  - Correo NUEVO → se crea el cliente y una sesión NO verificada en este dispositivo (alta < 1 min).
 *  - Correo EXISTENTE sin sesión propia → se emite la tarjeta pero NO se abre sesión: se envía un
 *    enlace mágico y se revocan sesiones no verificadas (impide que alguien que registró un correo
 *    ajeno vea tarjetas futuras de su dueño).
 *  - Sesión del mismo cliente → se emite la tarjeta directamente.
 */
export async function joinProgram(
  businessSlug: string,
  programId: string,
  input: unknown,
  ctx: RequestContext,
  current: CustomerActor | null,
): Promise<JoinResult> {
  const data = parseInput(joinProgramSchema, input);
  await enforceRateLimit(`join:ip:${ipKey(ctx.ip)}`, 15, 600);
  await enforceRateLimit(`join:email:${data.email}`, 6, 3600);

  const program = await getPublicProgram(businessSlug, programId);
  if (!program) throw errors.notFound("El programa");
  if (!program.joinable) throw errors.precondition(STAMP_DENIAL_MESSAGE[program.unavailableReason!]);
  const { security } = await getPlatformSettings();
  // Teléfono E.164 según el país del negocio. Con la casilla de WhatsApp, el número tiene que ser válido.
  const country = program.business.country;
  const phoneE164 = data.whatsappOptIn
    ? requireWhatsAppPhone(data.phone, country)
    : (() => {
        const n = normalizePhone(data.phone, country);
        return n.ok ? n.e164 : null;
      })();

  const outcome = await withPlatform(async (tx) => {
    let customer = await tx.customer.findUnique({ where: { email: data.email } });
    const isNew = !customer;
    customer ??= await tx.customer.create({ data: { email: data.email } });
    const trusted = isNew || current?.customerId === customer.id;
    const customerActor = { kind: "customer" as const, customerId: customer.id, sessionId: current?.sessionId ?? "" };

    await switchToTenant(tx, program.businessId);

    // Bloquea el programa para serializar el control de cupo (maxCards).
    const locked = await tx.$queryRaw<{ id: string; status: string; starts_at: Date; ends_at: Date | null; max_cards: number | null; card_expiry_days: number | null }[]>`
      SELECT id, status, starts_at, ends_at, max_cards, card_expiry_days FROM loyalty_programs WHERE id = ${program.id}::uuid FOR UPDATE`;
    const p = locked[0];
    if (!p || programAvailability({ status: p.status as never, startsAt: p.starts_at, endsAt: p.ends_at }, new Date())) {
      throw errors.precondition("El programa no está disponible.");
    }

    let profile = await tx.customerBusinessProfile.findUnique({
      where: { businessId_customerId: { businessId: program.businessId, customerId: customer.id } },
    });
    if (!profile) {
      profile = await tx.customerBusinessProfile
        .create({
          data: {
            businessId: program.businessId,
            customerId: customer.id,
            displayName: data.name,
            cedula: data.cedula,
            phone: data.phone,
            phoneE164,
            termsAcceptedAt: new Date(),
            termsVersion: security.termsVersion,
            // Se sincroniza desde el libro de consentimiento (abajo), solo con sesión de confianza.
            marketingOptIn: false,
          },
        })
        .catch(rethrowCedulaTaken);
    } else if (trusted && !profile.anonymizedAt) {
      profile = await tx.customerBusinessProfile
        .update({
          where: { id: profile.id },
          data: {
            displayName: data.name,
            termsAcceptedAt: new Date(),
            termsVersion: security.termsVersion,
            // La cédula es el identificador: solo se fija si el perfil aún no tiene una (no se sobrescribe desde el formulario público).
            ...(profile.cedula ? {} : { cedula: data.cedula }),
          },
        })
        .catch(rethrowCedulaTaken);
      if (data.phone && phoneE164 !== profile.phoneE164) {
        // Retira el consentimiento WhatsApp si era para otro número (PRO-RN-24).
        await setProfilePhoneTx(tx, { businessId: program.businessId, profileId: profile.id, phone: data.phone, phoneE164, actor: customerActor, ip: ctx.ip });
      } else if (data.phone && data.phone !== profile.phone) {
        await tx.customerBusinessProfile.update({ where: { id: profile.id }, data: { phone: data.phone } });
      }
    }
    if (profile.anonymizedAt && !trusted) {
      // Quien solo escribe un correo ajeno no debe enterarse de que su dueño pidió la eliminación: misma respuesta que siempre.
      return { customerId: customer.id, isNew, trusted, cardId: null };
    }
    if (profile.anonymizedAt) throw errors.precondition("Este cliente solicitó la eliminación de sus datos en este negocio.");
    if (trusted) {
      await applySignupConsentsTx(tx, {
        businessId: program.businessId,
        profileId: profile.id,
        marketingOptIn: data.marketingOptIn,
        whatsappOptIn: data.whatsappOptIn,
        phoneE164,
        actor: customerActor,
        ip: ctx.ip,
      });
    }

    let card = await tx.loyaltyCard.findFirst({ where: { programId: program.id, profileId: profile.id, status: "ACTIVE" } });
    if (!card) {
      if (p.max_cards !== null) {
        const issued = await tx.loyaltyCard.count({ where: { programId: program.id } });
        if (issued >= p.max_cards) throw errors.precondition("El programa alcanzó el límite de tarjetas.");
      }
      card = await issueCardTx(tx, {
        businessId: program.businessId,
        programId: program.id,
        profileId: profile.id,
        cardExpiryDays: p.card_expiry_days,
      });
      await audit(tx, customerActor, {
        businessId: program.businessId,
        action: "card.issued",
        entityType: "card",
        entityId: card.id,
        metadata: { programId: program.id, newCustomer: isNew },
        ip: ctx.ip,
      });
    }
    return { customerId: customer.id, isNew, trusted, cardId: card.id };
  });

  if (outcome.isNew && outcome.cardId) {
    const session = await createSession({ kind: "CUSTOMER", customerId: outcome.customerId, verified: false }, ctx.userAgent);
    return { status: "SESSION_CREATED", cardId: outcome.cardId, session };
  }
  if (outcome.trusted && outcome.cardId) return { status: "CARD_ISSUED", cardId: outcome.cardId };

  await revokeUnverifiedCustomerSessions(outcome.customerId);
  // La tarjeta ya quedó emitida (salvo datos eliminados, que no se revela): no se dice "revisa tu correo" si el correo no salió.
  if (!(await sendCustomerLoginLink(outcome.customerId, data.email))) {
    throw errors.precondition("Tu tarjeta está lista, pero no pudimos enviarte el correo. Pide el enlace en unos minutos desde Mis tarjetas.");
  }
  return { status: "CHECK_EMAIL", whatsappPending: data.whatsappOptIn };
}

// ───────────────────────── Vistas del cliente ─────────────────────────

const CUSTOMER_CARD_INCLUDE = {
  program: { select: { id: true, name: true, stampIcon: true, stampsRequired: true, rewardDescription: true, terms: true, afterRedeem: true, status: true, endsAt: true } },
  business: { select: { id: true, name: true, slug: true, logoKey: true, primaryColor: true, secondaryColor: true } },
  rewards: { where: { status: "AVAILABLE" }, select: { id: true, description: true, expiresAt: true, earnedAt: true } },
  walletPasses: { select: { platform: true } },
} satisfies Prisma.LoyaltyCardInclude;

export async function listMyCards(customer: CustomerActor) {
  return withPlatform((tx) =>
    tx.loyaltyCard.findMany({
      where: { profile: { customerId: customer.customerId, anonymizedAt: null }, status: { in: ["ACTIVE", "COMPLETED", "EXPIRED"] } },
      include: CUSTOMER_CARD_INCLUDE,
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    }),
  );
}

/** Tarjeta del cliente autenticado. Una tarjeta ajena responde NOT_FOUND (sin revelar su existencia). */
export async function getMyCard(customer: CustomerActor, cardId: string) {
  const id = uuidSchema.safeParse(cardId);
  if (!id.success) throw errors.notFound("La tarjeta");
  return withPlatform(async (tx) => {
    const card = await tx.loyaltyCard.findFirst({
      where: { id: id.data, profile: { customerId: customer.customerId, anonymizedAt: null }, status: { not: "REVOKED" } },
      include: {
        ...CUSTOMER_CARD_INCLUDE,
        profile: { select: { displayName: true } },
        stampTransactions: { orderBy: { createdAt: "desc" }, take: 50, select: { id: true, type: true, delta: true, cycle: true, createdAt: true } },
      },
    });
    if (!card) throw errors.notFound("La tarjeta");
    const redeemed = await tx.reward.findMany({
      where: { cardId: card.id, status: "REDEEMED" },
      orderBy: { redeemedAt: "desc" },
      take: 20,
      select: { id: true, description: true, redeemedAt: true, cycle: true },
    });
    return { ...card, redeemedRewards: redeemed };
  });
}

export interface PublicCardView {
  publicCode: string;
  stampCount: number;
  rewardAvailable: boolean;
  business: { name: string; slug: string; logoKey: string | null; primaryColor: string; secondaryColor: string };
  program: { name: string; stampIcon: string; stampsRequired: number; rewardDescription: string };
}

/**
 * Vista pública de solo lectura de una tarjeta, identificada por su código opaco permanente (el mismo del QR). Sin
 * sesión ni cuenta: el enlace permanente que el negocio comparte por WhatsApp apunta aquí. No expone datos personales
 * del cliente (ni correo, cédula o teléfono): solo marca, programa y avance de sellos. null si el código no existe o la
 * tarjeta está revocada o anonimizada.
 */
export async function getPublicCardByCode(code: string): Promise<PublicCardView | null> {
  const publicCode = normalizeCardCode(code);
  if (!publicCode) return null;
  return withPlatform(async (tx) => {
    const card = await tx.loyaltyCard.findFirst({
      where: { publicCode, status: { in: ["ACTIVE", "COMPLETED", "EXPIRED"] }, profile: { anonymizedAt: null } },
      select: {
        publicCode: true,
        stampCount: true,
        business: { select: { name: true, slug: true, logoKey: true, primaryColor: true, secondaryColor: true } },
        program: { select: { name: true, stampIcon: true, stampsRequired: true, rewardDescription: true } },
        rewards: { where: { status: "AVAILABLE" }, select: { id: true }, take: 1 },
      },
    });
    if (!card) return null;
    return {
      publicCode: card.publicCode,
      stampCount: card.stampCount,
      rewardAvailable: card.rewards.length > 0,
      business: card.business,
      program: card.program,
    };
  });
}

// ───────────────────────── Vistas del negocio ─────────────────────────

export async function listCustomers(actor: StaffActor, businessId: string, query: unknown) {
  assertPermission(actor, "customer:read", businessId);
  const q = parseInput(customerListSchema, query);
  return withTenant(businessId, async (tx) => {
    const where: Prisma.CustomerBusinessProfileWhereInput = {
      businessId,
      anonymizedAt: null,
      ...(q.q
        ? {
            OR: [
              { displayName: { contains: q.q, mode: "insensitive" } },
              { phone: { contains: q.q } },
              { customer: { email: { contains: q.q.toLowerCase() } } },
              { cards: { some: { publicCode: q.q.toUpperCase() } } },
              // Búsqueda por cédula (solo dígitos), si el texto trae alguno.
              ...(digitsOf(q.q) ? [{ cedula: { contains: digitsOf(q.q) } }] : []),
            ],
          }
        : {}),
    };
    const orderBy: Prisma.CustomerBusinessProfileOrderByWithRelationInput =
      q.sort === "name" ? { displayName: "asc" } : { updatedAt: "desc" };
    const [items, total] = await Promise.all([
      tx.customerBusinessProfile.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          customer: { select: { email: true } },
          cards: {
            select: { id: true, status: true, stampCount: true, lastStampAt: true, program: { select: { name: true, stampsRequired: true } } },
            orderBy: { issuedAt: "desc" },
          },
        },
      }),
      tx.customerBusinessProfile.count({ where }),
    ]);
    return toPage(items, total, q.page, q.pageSize);
  });
}

export async function getCustomerDetail(actor: StaffActor, businessId: string, profileId: string) {
  assertPermission(actor, "customer:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    const profile = await tx.customerBusinessProfile.findFirst({
      where: { id, businessId },
      include: {
        customer: { select: { email: true } },
        cards: {
          orderBy: { issuedAt: "desc" },
          include: {
            program: { select: { name: true, stampsRequired: true, stampIcon: true } },
            rewards: { orderBy: { earnedAt: "desc" }, include: { redeemedBy: { select: { name: true } } } },
            stampTransactions: { orderBy: { createdAt: "desc" }, take: 100, include: { performedBy: { select: { name: true } } } },
          },
        },
      },
    });
    if (!profile) throw errors.notFound("El cliente");
    // El correo vive en la cuenta global del cliente: si pidió la eliminación, este negocio ya no lo ve.
    return { ...profile, customer: { email: profile.anonymizedAt ? null : profile.customer.email } };
  });
}

/**
 * Enlace de wa.me para compartir con el cliente el enlace permanente de su tarjeta (vista pública `/t/<código>`).
 * "Abrir" no es enviar: el personal abre WhatsApp y manda el mensaje. Requiere teléfono válido y que el número no esté
 * en la lista de "no contactar". No registra consentimiento ni cuenta para campañas: es un mensaje puntual de servicio.
 */
export async function cardWhatsAppLink(actor: StaffActor, businessId: string, cardId: string): Promise<{ url: string }> {
  assertPermission(actor, "card:read", businessId);
  const id = parseInput(uuidSchema, cardId);
  return withTenant(businessId, async (tx) => {
    const card = await tx.loyaltyCard.findFirst({
      where: { id, businessId, status: { not: "REVOKED" } },
      select: {
        publicCode: true,
        program: { select: { name: true } },
        business: { select: { name: true } },
        profile: { select: { displayName: true, phoneE164: true, anonymizedAt: true } },
      },
    });
    if (!card) throw errors.notFound("La tarjeta");
    if (card.profile.anonymizedAt) throw errors.precondition("Este cliente solicitó la eliminación de sus datos en este negocio.");
    if (!card.profile.phoneE164) throw errors.precondition("Este cliente no tiene un teléfono válido para WhatsApp.");
    const excluded = await tx.contactExclusion.findFirst({ where: { businessId, phoneE164: card.profile.phoneE164, removedAt: null }, select: { id: true } });
    if (excluded) throw errors.precondition("Este número está en la lista de “no contactar”.");
    const url = `${env().APP_URL}/t/${card.publicCode}`;
    const text = `¡Hola ${card.profile.displayName}! Aquí tienes tu tarjeta de ${card.program.name} en ${card.business.name}. Ábrela cuando quieras: ${url}`;
    return { url: waMeUrl(card.profile.phoneE164, text) };
  });
}

/**
 * Identidad resuelta de un alta por correo + cédula (ver `resolveIdentityTx`).
 */
export type ResolvedIdentity = {
  /** Cuenta (customer) a la que se atribuye el alta; null solo en altas de invitado sin correo. */
  customerId: string | null;
  /** Perfil existente a reutilizar por cédula (la cédula ya identifica a un cliente del negocio); null = usar/crear por cuenta. */
  reuseProfileId: string | null;
  /** El correo creó una cuenta nueva. */
  isNewAccount: boolean;
  /** Se pueden escribir los datos del perfil (correo nuevo, sesión propia, o reutilización por cédula). */
  trusted: boolean;
  /** Se reutilizó un perfil por su cédula (de otra cuenta): hay que actualizar sus datos, no solo fijar la cédula. */
  reusedByCedula: boolean;
};

const GUEST_IDENTITY: ResolvedIdentity = { customerId: null, reuseProfileId: null, isNewAccount: false, trusted: false, reusedByCedula: false };

/**
 * Resuelve la identidad de un alta por correo + cédula, EN CONTEXTO DE PLATAFORMA (antes de `switchToTenant`): la
 * tabla `customers` solo se escribe con el bypass de RLS. El correo es la cuenta global; la cédula es el identificador
 * del cliente dentro del negocio. Si la cédula ya está registrada en el negocio (otra cuenta, o sin cuenta con ese
 * correo), ESE perfil es el cliente: se reutiliza y, cuando el correo está libre, se mueve la cuenta a ese correo
 * (actualiza también el correo de inicio de sesión). Así una reserva con una cédula ya registrada no se rechaza por
 * "cédula ya registrada": se actualizan los datos. Al anonimizar un perfil su cédula queda en null, así que nunca se
 * reutiliza un perfil con datos eliminados.
 */
async function resolveIdentityTx(
  tx: Tx,
  input: { businessId: string; email?: string; cedula?: string; sessionCustomerId?: string | null },
): Promise<ResolvedIdentity> {
  if (!input.email) return GUEST_IDENTITY;
  const account = await tx.customer.findUnique({ where: { email: input.email } });
  const byCedula = input.cedula
    ? await tx.customerBusinessProfile.findFirst({ where: { businessId: input.businessId, cedula: input.cedula } })
    : null;

  if (byCedula && account?.id !== byCedula.customerId) {
    // La cédula ya identifica a un cliente del negocio: ESE es el cliente. Si el correo no es de ninguna cuenta, se
    // mueve la cuenta dueña de la cédula a ese correo. Si el correo ya es de OTRA cuenta, no se fusiona (se conserva).
    if (!account) await tx.customer.update({ where: { id: byCedula.customerId }, data: { email: input.email } });
    return { customerId: byCedula.customerId, reuseProfileId: byCedula.id, isNewAccount: false, trusted: true, reusedByCedula: true };
  }

  const isNewAccount = !account;
  const customer = account ?? (await tx.customer.create({ data: { email: input.email } }));
  const trusted = isNewAccount || input.sessionCustomerId === customer.id;
  return { customerId: customer.id, reuseProfileId: null, isNewAccount, trusted, reusedByCedula: false };
}

/**
 * Transacción para altas del personal que pueden registrar un cliente (cita, visita o tarjeta con "Guardar como
 * cliente"). Sin correo es una transacción normal del negocio (invitado). Con correo, resuelve la identidad por correo
 * + cédula con el bypass de plataforma (reutiliza el perfil que ya tiene esa cédula y mueve el correo cuando se puede)
 * y el resto corre con RLS del negocio: si el alta falla, tampoco queda el cliente.
 */
export async function withCustomerIdentity<T>(
  businessId: string,
  input: { email?: string; cedula?: string; sessionCustomerId?: string | null },
  fn: (tx: Tx, identity: ResolvedIdentity) => Promise<T>,
) {
  if (!input.email) return withTenant(businessId, (tx) => fn(tx, GUEST_IDENTITY));
  return withPlatform(async (tx) => {
    const identity = await resolveIdentityTx(tx, { businessId, ...input });
    await switchToTenant(tx, businessId);
    return fn(tx, identity);
  });
}

/**
 * Registro en el local: el personal da de alta al cliente en este negocio, con la constancia de que el cliente aceptó
 * los términos y la política de privacidad en persona (queda en la auditoría quién lo registró). Sin consentimientos de
 * marketing: esos los da solo el cliente. Si el correo ya es cliente del negocio, se usa su perfil: solo se le fija la
 * cédula si aún no tenía una (no se sobrescriben sus demás datos). Si la cédula ya está registrada con otra cuenta
 * (identidad resuelta antes, `identity.reuseProfileId`), se reutiliza ese perfil y se actualizan su nombre y teléfono,
 * en vez de rechazar por "cédula ya registrada".
 */
export async function registerCustomerInPersonTx(
  tx: Tx,
  actor: StaffActor,
  input: { businessId: string; identity: ResolvedIdentity; name: string; cedula: string; phone?: string; termsVersion: string },
  ctx: RequestContext,
): Promise<{ profileId: string; created: boolean }> {
  const { businessId, identity } = input;

  // La cédula ya identifica a un cliente del negocio (resuelto en contexto plataforma): ese perfil ES el cliente, así
  // que en vez de rechazar por "cédula ya registrada" se reutiliza y se actualizan su nombre y teléfono.
  if (identity.reuseProfileId) {
    const owner = await tx.customerBusinessProfile.findUniqueOrThrow({ where: { id: identity.reuseProfileId } });
    if (owner.anonymizedAt) throw errors.precondition("Este cliente solicitó la eliminación de sus datos en este negocio.");
    const { country } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { country: true } });
    const phone = normalizePhone(input.phone, country);
    const updated = await tx.customerBusinessProfile.update({
      where: { id: owner.id },
      // La cédula ya está (por eso se reutilizó). Solo se toca el teléfono si venía en el formulario.
      data: { displayName: input.name, ...(input.phone !== undefined ? { phone: input.phone ?? null, phoneE164: phone.ok ? phone.e164 : null } : {}) },
    });
    await audit(tx, actor, {
      businessId,
      action: "customer.registered_in_person",
      entityType: "customer_profile",
      entityId: updated.id,
      metadata: { termsVersion: input.termsVersion, termsAcceptedInPerson: true, reusedByCedula: true },
      ip: ctx.ip,
    });
    return { profileId: updated.id, created: false };
  }

  const customerId = identity.customerId!;
  const existing = await tx.customerBusinessProfile.findUnique({ where: { businessId_customerId: { businessId, customerId } } });
  if (existing?.anonymizedAt) throw errors.precondition("Este cliente solicitó la eliminación de sus datos en este negocio.");
  if (existing) {
    // Perfil ya existente: no se tocan sus datos, salvo fijarle la cédula si todavía no la tenía.
    if (!existing.cedula) {
      await tx.customerBusinessProfile.update({ where: { id: existing.id }, data: { cedula: input.cedula } }).catch(rethrowCedulaTaken);
    }
    return { profileId: existing.id, created: false };
  }
  const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { country: true } });
  const phone = normalizePhone(input.phone, business.country);
  const profile = await tx.customerBusinessProfile
    .create({
      data: {
        businessId,
        customerId,
        displayName: input.name,
        cedula: input.cedula,
        phone: input.phone ?? null,
        phoneE164: phone.ok ? phone.e164 : null,
        termsAcceptedAt: new Date(),
        termsVersion: input.termsVersion,
        marketingOptIn: false,
      },
    })
    .catch(rethrowCedulaTaken);
  await audit(tx, actor, {
    businessId,
    action: "customer.registered_in_person",
    entityType: "customer_profile",
    entityId: profile.id,
    metadata: { termsVersion: input.termsVersion, termsAcceptedInPerson: true },
    ip: ctx.ip,
  });
  return { profileId: profile.id, created: true };
}

const createCustomerInPersonSchema = z.object({
  name: personNameSchema,
  cedula: cedulaSchema,
  email: emailSchema,
  phone: z.string().trim().max(30, "Máximo 30 caracteres.").optional().transform((v) => v || undefined),
  acceptTerms: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === "on" || v === "true")
    .refine((v) => v, "Confirma que el cliente aceptó los términos y la política de privacidad."),
});

/**
 * Alta de un cliente desde la lista de clientes del panel (registro en el local): cédula + correo + nombre, con los
 * términos aceptados en persona. OWNER y MANAGER (`customer:update`). Si el correo ya es cliente del negocio, usa su
 * perfil (le fija la cédula solo si no tenía). Reutiliza `registerCustomerInPersonTx`.
 */
export async function createCustomerInPerson(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext): Promise<{ profileId: string; created: boolean }> {
  assertPermission(actor, "customer:update", businessId);
  const data = parseInput(createCustomerInPersonSchema, input);
  const { security } = await getPlatformSettings();
  return withCustomerIdentity(businessId, { email: data.email, cedula: data.cedula }, (tx, identity) =>
    registerCustomerInPersonTx(
      tx,
      actor,
      { businessId, identity, name: data.name, cedula: data.cedula, phone: data.phone, termsVersion: security.termsVersion },
      ctx,
    ),
  );
}

/**
 * Corrige el nombre del cliente en este negocio (no en los demás: cada negocio tiene su perfil). El nombre sale en el
 * pase de Wallet, así que se actualizan los pases de sus tarjetas en la misma transacción. La auditoría no guarda el
 * nombre (es un dato personal que la supresión debe poder borrar).
 */
export async function renameCustomer(actor: StaffActor, businessId: string, profileId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "customer:update", businessId);
  const id = parseInput(uuidSchema, profileId);
  const { name } = parseInput(customerNameSchema, input);
  return withTenant(businessId, async (tx) => {
    const p = await tx.customerBusinessProfile.findFirst({ where: { id, businessId, anonymizedAt: null }, select: { displayName: true } });
    if (!p) throw errors.notFound("El cliente");
    if (p.displayName === name) return { changed: false };
    await tx.customerBusinessProfile.update({ where: { id }, data: { displayName: name } });
    const cards = await tx.loyaltyCard.findMany({ where: { profileId: id, businessId }, select: { id: true } });
    for (const c of cards) await enqueueWalletSync(tx, businessId, c.id, "customer_renamed");
    await audit(tx, actor, { businessId, action: "customer.renamed", entityType: "customer_profile", entityId: id, ip: ctx.ip });
    return { changed: true };
  });
}

const updateCustomerSchema = z.object({
  name: personNameSchema,
  cedula: cedulaSchema,
  email: emailSchema,
  phone: z.string().trim().max(30, "Máximo 30 caracteres.").optional().transform((v) => v || undefined),
});

/**
 * Editar los datos del cliente en ESTE negocio desde su ficha: nombre, cédula, correo y teléfono (OWNER y MANAGER,
 * `customer:update`). El correo es la cuenta global: se actualiza solo si el nuevo está libre; si pertenece a otra
 * cuenta no se fusiona (error). La cédula es única por negocio (error si choca). El nombre sale en el pase de Wallet,
 * así que al cambiarlo se encolan sus pases en la misma transacción. No cambia los consentimientos ni las tarjetas.
 */
export async function updateCustomer(actor: StaffActor, businessId: string, profileId: string, input: unknown, ctx: RequestContext): Promise<{ changed: boolean }> {
  assertPermission(actor, "customer:update", businessId);
  const id = parseInput(uuidSchema, profileId);
  const data = parseInput(updateCustomerSchema, input);
  // El correo vive en `customers` (cuenta global), que solo se escribe con el bypass de RLS: se resuelve en contexto de
  // plataforma antes de pasar al contexto del negocio para el resto de los campos del perfil.
  return withPlatform(async (tx) => {
    const profile = await tx.customerBusinessProfile.findFirst({
      where: { id, businessId, anonymizedAt: null },
      select: { id: true, customerId: true, displayName: true, cedula: true, phone: true },
    });
    if (!profile) throw errors.notFound("El cliente");
    const { country } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { country: true } });

    let changed = false;
    // Correo (cuenta global): se mueve solo si cambió y está libre; si es de otra cuenta, no se fusiona.
    const currentEmail = (await tx.customer.findUniqueOrThrow({ where: { id: profile.customerId }, select: { email: true } })).email;
    if (data.email !== currentEmail) {
      const taken = await tx.customer.findUnique({ where: { email: data.email }, select: { id: true } });
      if (taken && taken.id !== profile.customerId) throw errors.conflict(EMAIL_TAKEN_MSG);
      await tx.customer.update({ where: { id: profile.customerId }, data: { email: data.email } }).catch(rethrowEmailTaken);
      changed = true;
    }

    // Resto de los campos: con la RLS del negocio.
    await switchToTenant(tx, businessId);
    const phone = normalizePhone(data.phone, country);
    const newPhone = data.phone ?? null;
    const patch: Prisma.CustomerBusinessProfileUpdateInput = {};
    if (data.name !== profile.displayName) patch.displayName = data.name;
    if (data.cedula !== profile.cedula) patch.cedula = data.cedula;
    if (newPhone !== (profile.phone ?? null)) {
      patch.phone = newPhone;
      patch.phoneE164 = phone.ok ? phone.e164 : null;
    }
    if (Object.keys(patch).length > 0) {
      await tx.customerBusinessProfile.update({ where: { id }, data: patch }).catch(rethrowCedulaTaken);
      // El nombre sale en el pase: al cambiarlo, se actualizan los pases de sus tarjetas.
      if (patch.displayName !== undefined) {
        const cards = await tx.loyaltyCard.findMany({ where: { profileId: id, businessId }, select: { id: true } });
        for (const c of cards) await enqueueWalletSync(tx, businessId, c.id, "customer_renamed");
      }
      changed = true;
    }

    if (changed) await audit(tx, actor, { businessId, action: "customer.updated", entityType: "customer_profile", entityId: id, ip: ctx.ip });
    return { changed };
  });
}

/** Solicitud de acceso (portabilidad): datos del cliente en ESTE negocio. */
export async function exportCustomerData(actor: StaffActor, businessId: string, profileId: string, ctx: RequestContext) {
  assertPermission(actor, "customer:privacy", businessId);
  const profile = await getCustomerDetail(actor, businessId, profileId);
  const { consents, campaignMessages } = await withTenant(businessId, async (tx) => {
    await audit(tx, actor, { businessId, action: "customer.data_exported", entityType: "customer_profile", entityId: profile.id, ip: ctx.ip });
    return { consents: await consentRecordsTx(tx, profile.id), campaignMessages: await campaignMessagesForProfileTx(tx, profile.id) };
  });
  return {
    exportedAt: new Date().toISOString(),
    profile: {
      name: profile.displayName,
      cedula: profile.cedula,
      email: profile.customer.email,
      phone: profile.phone,
      phoneE164: profile.phoneE164,
      termsAcceptedAt: profile.termsAcceptedAt,
      termsVersion: profile.termsVersion,
      marketingOptIn: profile.marketingOptIn,
      createdAt: profile.createdAt,
    },
    cards: profile.cards.map((c) => ({
      program: c.program.name,
      status: c.status,
      stamps: c.stampCount,
      cycle: c.cycle,
      issuedAt: c.issuedAt,
      history: c.stampTransactions.map((t) => ({ type: t.type, delta: t.delta, at: t.createdAt })),
      rewards: c.rewards.map((r) => ({ description: r.description, status: r.status, earnedAt: r.earnedAt, redeemedAt: r.redeemedAt })),
    })),
    // Derecho de acceso (PRO-RN-27): historial completo de consentimiento de marketing.
    consents: consents.map((r) => ({
      channel: r.channel,
      action: r.action,
      source: r.source,
      phoneE164: r.phoneE164,
      textVersion: r.textVersion,
      note: r.note,
      actorType: r.actorType,
      at: r.createdAt,
    })),
    // Derecho de acceso (PRO-RN-27): mensajes de campañas preparados para el cliente (INC-11).
    campaignMessages,
  };
}

/**
 * Solicitud de supresión: anonimiza el perfil en este negocio y revoca sus tarjetas.
 * Se conservan las transacciones (sin datos personales) para la integridad contable y estadística.
 */
export async function anonymizeCustomer(actor: StaffActor, businessId: string, profileId: string, ctx: RequestContext) {
  assertPermission(actor, "customer:privacy", businessId);
  const id = parseInput(uuidSchema, profileId);
  await withTenant(businessId, async (tx) => {
    const p = await tx.customerBusinessProfile.findFirst({ where: { id, businessId, anonymizedAt: null } });
    if (!p) throw errors.notFound("El cliente");
    await tx.customerBusinessProfile.update({
      where: { id },
      data: { displayName: "Cliente eliminado", phone: null, phoneE164: null, cedula: null, marketingOptIn: false, anonymizedAt: new Date() },
    });
    // Baja de todos los canales de marketing (PRO-RN-27); el libro de consentimiento se conserva como constancia.
    await withdrawAllForAnonymizationTx(tx, { businessId, profileId: id, actor, ip: ctx.ip });
    // Sale de los envíos pendientes y se borran su número y sus mensajes preparados (PRO-RN-27, INC-11).
    const campaignRecipientsExcluded = await redactCampaignRecipientsForAnonymizationTx(tx, businessId, id);
    await tx.loyaltyCard.updateMany({ where: { profileId: id, status: { in: ["ACTIVE", "COMPLETED", "EXPIRED"] } }, data: { status: "REVOKED" } });
    await audit(tx, actor, {
      businessId,
      action: "customer.anonymized",
      entityType: "customer_profile",
      entityId: id,
      metadata: { campaignRecipientsExcluded },
      ip: ctx.ip,
    });
  });
}

export function assertCardCodeShape(code: string | null): asserts code is string {
  if (!code) throw new AppError("VALIDATION", "Código de tarjeta inválido.");
}

const cardListSchema = customerListSchema.pick({ page: true, pageSize: true, q: true }).extend({
  status: z.enum(["ACTIVE", "COMPLETED", "EXPIRED", "REVOKED"]).optional(),
  programId: uuidSchema.optional(),
});

export async function listCards(actor: StaffActor, businessId: string, query: unknown) {
  assertPermission(actor, "card:read", businessId);
  const q = parseInput(cardListSchema, query);
  const where: Prisma.LoyaltyCardWhereInput = {
    businessId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.programId ? { programId: q.programId } : {}),
    ...(q.q
      ? { OR: [{ publicCode: { startsWith: q.q.toUpperCase().replace(/\s/g, "") } }, { profile: { displayName: { contains: q.q, mode: "insensitive" } } }] }
      : {}),
  };
  return withTenant(businessId, async (tx) => {
    const [items, total, programs] = await Promise.all([
      tx.loyaltyCard.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          program: { select: { name: true, stampsRequired: true, stampIcon: true } },
          profile: { select: { id: true, displayName: true } },
          rewards: { where: { status: "AVAILABLE" }, select: { id: true } },
        },
      }),
      tx.loyaltyCard.count({ where }),
      tx.loyaltyProgram.findMany({ where: { businessId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return { ...toPage(items, total, q.page, q.pageSize), programs };
  });
}
