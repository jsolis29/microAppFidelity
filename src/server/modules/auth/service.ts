import { prismaBase } from "@/server/db/client";
import { withPlatform } from "@/server/db/tenant";
import { env } from "@/server/env";
import { generateToken, hashToken } from "@/server/auth/crypto";
import { burnPasswordCheck, hashPassword, verifyPassword } from "@/server/auth/password";
import { createSession, deleteAllUserSessions, revokeUnverifiedCustomerSessions } from "@/server/auth/session-store";
import { buttonEmail, trySendEmail } from "@/server/email";
import { audit } from "@/server/lib/audit";
import { AppError, errors, fromZodError } from "@/server/lib/errors";
import { parseInput as parse } from "@/server/lib/validation";
import { ipKey } from "@/server/lib/client-ip";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { acceptInvitationSchema, loginSchema, passwordSchema, requestResetSchema, resetPasswordSchema, emailSchema } from "./schemas";

const INVALID_LOGIN = () => new AppError("UNAUTHENTICATED", "Correo o contraseña incorrectos.");
const RESET_TTL_MS = 30 * 60 * 1000;
const CUSTOMER_LINK_TTL_MS = 20 * 60 * 1000;

// ───────────────────────── Personal ─────────────────────────

export async function loginStaff(input: unknown, ctx: RequestContext) {
  const { email, password } = parse(loginSchema, input);
  await enforceRateLimit(`login:ip:${ipKey(ctx.ip)}`, 30, 600);
  // Por correo Y conexión: si fuera solo por correo, cualquiera podría bloquear la entrada de otra persona.
  await enforceRateLimit(`login:email-ip:${email}:${ipKey(ctx.ip)}`, 10, 900);
  // Tope alto por correo, para frenar un ataque repartido entre muchas conexiones.
  await enforceRateLimit(`login:email:${email}`, 100, 900);

  const user = await prismaBase().user.findUnique({ where: { email } });
  if (!user?.passwordHash) {
    await burnPasswordCheck(password);
    throw INVALID_LOGIN();
  }
  if (!(await verifyPassword(user.passwordHash, password))) throw INVALID_LOGIN();
  if (user.status !== "ACTIVE") throw new AppError("FORBIDDEN", "Tu cuenta está suspendida. Contacta al administrador.");

  const session = await createSession({ kind: "STAFF", userId: user.id }, ctx.userAgent);
  await prismaBase().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await withPlatform((tx) =>
    audit(tx, { kind: "system" }, { businessId: null, action: "auth.login", entityType: "user", entityId: user.id, ip: ctx.ip }),
  );
  return session;
}

/** Siempre responde igual, exista o no la cuenta y aunque falle el correo (no permite enumerar usuarios). */
export async function requestStaffPasswordReset(input: unknown, ctx: RequestContext): Promise<void> {
  const { email } = parse(requestResetSchema, input);
  await enforceRateLimit(`reset:ip:${ipKey(ctx.ip)}`, 10, 900);
  await enforceRateLimit(`reset:email:${email}`, 3, 900);

  const user = await prismaBase().user.findUnique({ where: { email } });
  if (!user || user.status !== "ACTIVE") return;

  const token = generateToken();
  await prismaBase().authToken.create({
    data: { tokenHash: hashToken(token), purpose: "STAFF_PASSWORD_RESET", userId: user.id, expiresAt: new Date(Date.now() + RESET_TTL_MS) },
  });
  const url = `${env().APP_URL}/recuperar/${token}`;
  await trySendEmail({
    to: user.email,
    subject: "Restablece tu acceso a SelloClub",
    ...buttonEmail({
      title: "Restablecer contraseña",
      intro: "Recibimos una solicitud para restablecer tu contraseña. El enlace vence en 30 minutos.",
      cta: "Crear nueva contraseña",
      url,
      footer: "Si no fuiste tú, ignora este correo.",
    }),
  });
}

async function consumeToken(token: string, purpose: "STAFF_PASSWORD_RESET" | "CUSTOMER_LOGIN") {
  // Consumo atómico: solo una petición puede marcar el token como usado.
  const rows = await prismaBase().$queryRaw<{ user_id: string | null; customer_id: string | null }[]>`
    UPDATE auth_tokens SET consumed_at = now()
    WHERE token_hash = ${hashToken(token)} AND purpose = ${purpose}::"AuthTokenPurpose"
      AND consumed_at IS NULL AND expires_at > now()
    RETURNING user_id, customer_id`;
  const row = rows[0];
  if (!row) throw new AppError("PRECONDITION_FAILED", "El enlace no es válido o ya venció. Solicita uno nuevo.");
  return row;
}

export async function resetStaffPassword(input: unknown, ctx: RequestContext): Promise<void> {
  const { token, password } = parse(resetPasswordSchema, input);
  await enforceRateLimit(`reset-use:ip:${ipKey(ctx.ip)}`, 20, 900);
  const { user_id: userId } = await consumeToken(token, "STAFF_PASSWORD_RESET");
  if (!userId) throw errors.precondition("El enlace no es válido.");
  await prismaBase().user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() },
  });
  // Los demás enlaces que se hayan pedido dejan de servir.
  await prismaBase().authToken.updateMany({ where: { userId, purpose: "STAFF_PASSWORD_RESET", consumedAt: null }, data: { consumedAt: new Date() } });
  await deleteAllUserSessions(userId); // cierra sesiones abiertas en otros dispositivos
  await withPlatform((tx) =>
    audit(tx, { kind: "system" }, { businessId: null, action: "auth.password_reset", entityType: "user", entityId: userId, ip: ctx.ip }),
  );
}

// ───────────────────────── Invitaciones ─────────────────────────

/** Información pública de una invitación pendiente (para la pantalla de aceptación). */
export async function getInvitationPreview(token: string) {
  if (!token || token.length > 100) return null;
  return withPlatform(async (tx) => {
    const inv = await tx.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { business: { select: { name: true, status: true } } },
    });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= new Date() || inv.business.status === "ARCHIVED") return null;
    const existing = await tx.user.findUnique({ where: { email: inv.email }, select: { id: true } });
    return { email: inv.email, role: inv.role, businessName: inv.business.name, accountExists: Boolean(existing) };
  });
}

/**
 * Acepta una invitación. El token (enviado al correo) prueba la propiedad del correo.
 * - Si la cuenta no existe: se crea con nombre y contraseña.
 * - Si existe: se exige su contraseña actual (no se puede secuestrar una cuenta con una invitación).
 */
export async function acceptInvitation(input: unknown, ctx: RequestContext) {
  const data = parse(acceptInvitationSchema, input);
  await enforceRateLimit(`invite:ip:${ipKey(ctx.ip)}`, 20, 900);

  const result = await withPlatform(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM invitations WHERE token_hash = ${hashToken(data.token)}
        AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`;
    const invId = rows[0]?.id;
    if (!invId) throw errors.precondition("La invitación no es válida o ya venció.");
    const inv = await tx.invitation.findUniqueOrThrow({ where: { id: invId } });

    let user = await tx.user.findUnique({ where: { email: inv.email } });
    if (user) {
      if (!user.passwordHash || !(await verifyPassword(user.passwordHash, data.password))) {
        throw new AppError("UNAUTHENTICATED", "La contraseña de tu cuenta existente no es correcta.");
      }
      if (user.status !== "ACTIVE") throw errors.forbidden();
    } else {
      const pw = passwordSchema.safeParse(data.password);
      if (!pw.success) throw fromZodError(pw.error);
      if (!data.name) throw new AppError("VALIDATION", "Escribe tu nombre.", { name: ["Escribe tu nombre."] });
      user = await tx.user.create({
        data: { email: inv.email, name: data.name, passwordHash: await hashPassword(pw.data), passwordChangedAt: new Date() },
      });
    }

    if (inv.role === "OWNER") {
      const owner = await tx.businessMembership.findFirst({ where: { businessId: inv.businessId, role: "OWNER", status: "ACTIVE", userId: { not: user.id } } });
      if (owner) throw errors.conflict("El negocio ya tiene un propietario activo.");
    }
    const existing = await tx.businessMembership.findUnique({
      where: { businessId_userId: { businessId: inv.businessId, userId: user.id } },
    });
    if (existing) {
      await tx.businessMembership.update({
        where: { id: existing.id },
        data: { role: inv.role, status: "ACTIVE", revokedAt: null },
      });
    } else {
      await tx.businessMembership.create({ data: { businessId: inv.businessId, userId: user.id, role: inv.role } });
    }
    await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } });
    await audit(tx, { kind: "system" }, {
      businessId: inv.businessId,
      action: "staff.invitation_accepted",
      entityType: "user",
      entityId: user.id,
      metadata: { role: inv.role, invitationId: inv.id },
      ip: ctx.ip,
    });
    return { userId: user.id, businessId: inv.businessId };
  });

  const session = await createSession({ kind: "STAFF", userId: result.userId }, ctx.userAgent);
  return { ...session, businessId: result.businessId };
}

// ───────────────────────── Clientes (enlace mágico) ─────────────────────────

export async function requestCustomerLoginLink(input: unknown, ctx: RequestContext): Promise<void> {
  const email = parse(emailSchema, (input as { email?: unknown })?.email);
  await enforceRateLimit(`clogin:ip:${ipKey(ctx.ip)}`, 10, 900);
  await enforceRateLimit(`clogin:email:${email}`, 3, 900);

  const customer = await withPlatform((tx) => tx.customer.findUnique({ where: { email } }));
  if (!customer) return; // misma respuesta exista o no
  await sendCustomerLoginLink(customer.id, email);
}

/** Emite y envía un enlace mágico (uso interno; el llamador aplica rate limiting). Devuelve si el correo salió. */
export async function sendCustomerLoginLink(customerId: string, email: string): Promise<boolean> {
  const token = generateToken();
  await prismaBase().authToken.create({
    data: { tokenHash: hashToken(token), purpose: "CUSTOMER_LOGIN", customerId, expiresAt: new Date(Date.now() + CUSTOMER_LINK_TTL_MS) },
  });
  return trySendEmail({
    to: email,
    subject: "Accede a tus tarjetas de SelloClub",
    ...buttonEmail({
      title: "Tus tarjetas de fidelidad",
      intro: "Usa este enlace para ver tus tarjetas en este dispositivo. Vence en 20 minutos.",
      cta: "Ver mis tarjetas",
      url: `${env().APP_URL}/mis-tarjetas/acceso/${token}`,
      footer: "Si no lo solicitaste, ignora este correo.",
    }),
  });
}

export async function consumeCustomerLoginLink(token: string, ctx: RequestContext) {
  await enforceRateLimit(`clogin-use:ip:${ipKey(ctx.ip)}`, 30, 900);
  const { customer_id: customerId } = await consumeToken(token, "CUSTOMER_LOGIN");
  if (!customerId) throw errors.precondition("El enlace no es válido.");
  // Posesión del correo demostrada: se verifica y se revocan sesiones sin verificar (posible suplantación).
  await withPlatform((tx) => tx.customer.update({ where: { id: customerId }, data: { emailVerifiedAt: new Date() } }));
  await revokeUnverifiedCustomerSessions(customerId);
  return createSession({ kind: "CUSTOMER", customerId, verified: true }, ctx.userAgent);
}
