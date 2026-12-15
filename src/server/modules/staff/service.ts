import type { MembershipRole } from "@/generated/prisma/enums";
import { generateToken, hashToken } from "@/server/auth/crypto";
import { assertPermission, assignableRoles, isSuperAdmin, membershipFor, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { buttonEmail, trySendEmail } from "@/server/email";
import { env } from "@/server/env";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { staffInviteSchema } from "@/server/modules/businesses/schemas";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const ROLE_LABEL: Record<MembershipRole, string> = {
  OWNER: "Propietario",
  MANAGER: "Administrador",
  EMPLOYEE: "Empleado",
};

/** Crea la invitación dentro de una transacción existente y devuelve el token en claro (solo para el correo). */
export async function createInvitationTx(
  tx: Tx,
  input: { businessId: string; businessName: string; email: string; role: MembershipRole; invitedById: string | null },
): Promise<{ invitationId: string; token: string }> {
  // Reemplaza invitaciones pendientes previas al mismo correo.
  await tx.invitation.updateMany({
    where: { businessId: input.businessId, email: input.email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const token = generateToken();
  const inv = await tx.invitation.create({
    data: {
      businessId: input.businessId,
      email: input.email,
      role: input.role,
      tokenHash: hashToken(token),
      invitedById: input.invitedById,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  });
  return { invitationId: inv.id, token };
}

/** Devuelve false si el correo no salió: la invitación ya está guardada y se puede reenviar. */
export async function sendInvitationEmail(email: string, businessName: string, role: MembershipRole, token: string): Promise<boolean> {
  return trySendEmail({
    to: email,
    subject: `Invitación para unirte a ${businessName} en SelloClub`,
    ...buttonEmail({
      title: `Te invitaron a ${businessName}`,
      intro: `Fuiste invitado como ${ROLE_LABEL[role].toLowerCase()} para gestionar el programa de fidelización. La invitación vence en 7 días.`,
      cta: "Aceptar invitación",
      url: `${env().APP_URL}/invitacion/${token}`,
    }),
  });
}

export async function listStaff(actor: StaffActor, businessId: string) {
  assertPermission(actor, "staff:manage", businessId);
  return withTenant(businessId, async (tx) => {
    const [members, invitations] = await Promise.all([
      tx.businessMembership.findMany({
        where: { businessId },
        include: { user: { select: { id: true, name: true, email: true, status: true, lastLoginAt: true } } },
        orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      }),
      tx.invitation.findMany({
        where: { businessId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      }),
    ]);
    return { members, invitations };
  });
}

function actorRoleIn(actor: StaffActor, businessId: string): MembershipRole | "SUPER_ADMIN" {
  return isSuperAdmin(actor) ? "SUPER_ADMIN" : (membershipFor(actor, businessId)?.role ?? "EMPLOYEE");
}

export async function inviteStaff(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext): Promise<{ emailSent: boolean }> {
  assertPermission(actor, "staff:manage", businessId);
  const data = parseInput(staffInviteSchema, input);
  if (!assignableRoles(actorRoleIn(actor, businessId)).includes(data.role)) throw errors.forbidden();
  await enforceRateLimit(`invite-send:${businessId}`, 30, 3600);

  const { token, businessName } = await withTenant(businessId, async (tx) => {
    const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true } });
    const existing = await tx.businessMembership.findFirst({
      where: { businessId, status: "ACTIVE", user: { email: data.email } },
    });
    if (existing) throw errors.conflict("Esa persona ya forma parte del equipo.");
    if (data.role === "OWNER") await assertNoActiveOwner(tx, businessId);
    // Invitar de nuevo reemplaza la invitación pendiente: no puede pisar una de un rol que este usuario no asigna.
    const pending = await tx.invitation.findFirst({
      where: { businessId, email: data.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { role: true },
    });
    if (pending && !assignableRoles(actorRoleIn(actor, businessId)).includes(pending.role)) throw errors.forbidden();
    const inv = await createInvitationTx(tx, {
      businessId,
      businessName: business.name,
      email: data.email,
      role: data.role,
      invitedById: actor.userId,
    });
    await audit(tx, actor, {
      businessId,
      action: "staff.invited",
      entityType: "invitation",
      entityId: inv.invitationId,
      metadata: { role: data.role },
      ip: ctx.ip,
    });
    return { token: inv.token, businessName: business.name };
  });
  return { emailSent: await sendInvitationEmail(data.email, businessName, data.role, token) };
}

export async function revokeInvitation(actor: StaffActor, businessId: string, invitationId: string, ctx: RequestContext) {
  assertPermission(actor, "staff:manage", businessId);
  const id = parseInput(uuidSchema, invitationId);
  await withTenant(businessId, async (tx) => {
    const pending = { id, businessId, acceptedAt: null, revokedAt: null };
    const inv = await tx.invitation.findFirst({ where: pending, select: { role: true } });
    if (!inv) throw errors.notFound("La invitación");
    if (!assignableRoles(actorRoleIn(actor, businessId)).includes(inv.role)) throw errors.forbidden();
    const r = await tx.invitation.updateMany({
      where: pending,
      data: { revokedAt: new Date() },
    });
    if (r.count === 0) throw errors.notFound("La invitación");
    await audit(tx, actor, { businessId, action: "staff.invitation_revoked", entityType: "invitation", entityId: id, ip: ctx.ip });
  });
}

async function assertNoActiveOwner(tx: Tx, businessId: string) {
  const owner = await tx.businessMembership.findFirst({ where: { businessId, role: "OWNER", status: "ACTIVE" }, select: { id: true } });
  if (owner) throw errors.conflict("El negocio ya tiene un propietario activo.");
}

async function loadManageableMember(tx: Tx, actor: StaffActor, businessId: string, membershipId: string) {
  const member = await tx.businessMembership.findFirst({ where: { id: membershipId, businessId } });
  if (!member) throw errors.notFound("El miembro");
  if (member.userId === actor.userId) throw new AppError("FORBIDDEN", "No puedes modificar tu propio acceso.");
  if (member.role === "OWNER") throw new AppError("FORBIDDEN", "El acceso del propietario no se puede modificar aquí.");
  if (!assignableRoles(actorRoleIn(actor, businessId)).includes(member.role)) throw errors.forbidden();
  return member;
}

export async function revokeMember(actor: StaffActor, businessId: string, membershipId: string, ctx: RequestContext) {
  assertPermission(actor, "staff:manage", businessId);
  const id = parseInput(uuidSchema, membershipId);
  await withTenant(businessId, async (tx) => {
    const member = await loadManageableMember(tx, actor, businessId, id);
    // INC-14: el trigger `business_memberships_unlink_professional` rompe el vínculo barbero ↔ membresía al revocar
    // (el barbero sigue existiendo). Aquí solo se lee para dejarlo en la auditoría.
    const linked = await tx.professional.findFirst({ where: { businessId, membershipId: id }, select: { id: true } });
    await tx.businessMembership.update({ where: { id }, data: { status: "REVOKED", revokedAt: new Date() } });
    await audit(tx, actor, {
      businessId,
      action: "staff.revoked",
      entityType: "membership",
      entityId: id,
      metadata: { userId: member.userId, role: member.role, unlinkedProfessionalId: linked?.id ?? null },
      ip: ctx.ip,
    });
  });
}

export async function changeMemberRole(
  actor: StaffActor,
  businessId: string,
  membershipId: string,
  role: unknown,
  ctx: RequestContext,
) {
  assertPermission(actor, "staff:manage", businessId);
  const id = parseInput(uuidSchema, membershipId);
  const { role: newRole } = parseInput(staffInviteSchema.pick({ role: true }), { role });
  if (!assignableRoles(actorRoleIn(actor, businessId)).includes(newRole)) throw errors.forbidden();
  await withTenant(businessId, async (tx) => {
    const member = await loadManageableMember(tx, actor, businessId, id);
    if (newRole === "OWNER") await assertNoActiveOwner(tx, businessId);
    await tx.businessMembership.update({ where: { id }, data: { role: newRole, status: "ACTIVE", revokedAt: null } });
    await audit(tx, actor, {
      businessId,
      action: "staff.role_changed",
      entityType: "membership",
      entityId: id,
      metadata: { from: member.role, to: newRole },
      ip: ctx.ip,
    });
  });
}
