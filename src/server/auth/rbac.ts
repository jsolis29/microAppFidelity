import type { BusinessStatus, MembershipRole, PlatformRole } from "@/generated/prisma/enums";
import { errors } from "@/server/lib/errors";
import { hasSubscriptionAccess } from "@/server/modules/businesses/subscription";

export const PERMISSIONS = [
  "business:update",
  "program:manage",
  "staff:manage",
  "customer:read",
  "customer:privacy",
  /** Corregir el nombre del cliente en este negocio (OWNER y MANAGER). */
  "customer:update",
  "card:read",
  "stamp:create",
  "stamp:adjust",
  "reward:redeem",
  "report:read",
  "audit:read",
  /** Barbería: ver barberos, servicios y (más adelante) la agenda. */
  "appointment:read",
  /** Barbería: gestionar barberos, servicios y horarios. */
  "schedule:manage",
  /** Barbería: crear, reprogramar, confirmar y cancelar citas (incluye a quien atiende la recepción). */
  "appointment:manage",
  /** Barbería: anular una asistencia marcada por error (dentro de 24 h; CIT-RN-15). */
  "attendance:void",
  /** Consentimiento de marketing: ver el estado y el historial (PRO-15). */
  "consent:read",
  /** Consentimiento de marketing: registrar la baja que pide el cliente (PRO-13). Nunca un alta (D5). */
  "consent:withdraw",
  /** Promociones: ver la lista y el detalle (PO §0.1: OWNER, MANAGER y super admin en lectura). */
  "promotion:read",
  /** Promociones: crear, editar, activar, pausar, finalizar y duplicar (OWNER y MANAGER). */
  "promotion:manage",
  /** Lista "no contactar": bloquear o desbloquear un número aunque tenga consentimiento (PRO-RN-23: OWNER y MANAGER). */
  "contact:exclude",
  /** Campañas: preparar el envío, abrir WhatsApp, marcar "Lo envié", saltar y deshacer (PO §0.1: OWNER y MANAGER). */
  "campaign:send",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<MembershipRole, ReadonlySet<Permission>> = {
  OWNER: new Set(PERMISSIONS),
  MANAGER: new Set<Permission>([
    "business:update",
    "program:manage",
    "staff:manage",
    "customer:read",
    "customer:privacy",
    "customer:update",
    "card:read",
    "stamp:create",
    "stamp:adjust",
    "reward:redeem",
    "report:read",
    "appointment:read",
    "schedule:manage",
    "appointment:manage",
    "attendance:void",
    "consent:read",
    "consent:withdraw",
    "promotion:read",
    "promotion:manage",
    "contact:exclude",
    "campaign:send",
  ]),
  EMPLOYEE: new Set<Permission>([
    "customer:read",
    "card:read",
    "stamp:create",
    "reward:redeem",
    "appointment:read",
    "appointment:manage",
    "consent:withdraw",
  ]),
};

/** Permisos que el SUPER_ADMIN tiene sobre cualquier negocio (no opera en caja). */
const SUPER_ADMIN_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  "business:update",
  "program:manage",
  "staff:manage",
  "customer:read",
  "customer:privacy",
  "card:read",
  "report:read",
  "audit:read",
  "appointment:read",
  "schedule:manage",
  "consent:read",
  "promotion:read",
]);

export interface MembershipInfo {
  membershipId: string;
  businessId: string;
  businessSlug: string;
  businessName: string;
  businessStatus: BusinessStatus;
  /** Suscripción del negocio (se cargan junto con la membresía: sin consultas extra por petición). */
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  role: MembershipRole;
}

export interface StaffActor {
  kind: "staff";
  userId: string;
  sessionId: string;
  email: string;
  name: string;
  platformRole: PlatformRole;
  memberships: MembershipInfo[];
}

export interface CustomerActor {
  kind: "customer";
  customerId: string;
  sessionId: string;
}

export function isSuperAdmin(actor: StaffActor): boolean {
  return actor.platformRole === "SUPER_ADMIN";
}

export function roleHas(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function membershipFor(actor: StaffActor, businessId: string): MembershipInfo | undefined {
  return actor.memberships.find((m) => m.businessId === businessId);
}

/**
 * El personal de un negocio activo cuya prueba/suscripción venció queda bloqueado.
 * El SUPER_ADMIN nunca se bloquea por suscripción.
 */
export function isSubscriptionBlocked(actor: StaffActor, m: MembershipInfo, now: Date = new Date()): boolean {
  return m.businessStatus === "ACTIVE" && !isSuperAdmin(actor) && !hasSubscriptionAccess(m, now);
}

export function can(actor: StaffActor, permission: Permission, businessId: string): boolean {
  const m = membershipFor(actor, businessId);
  if (m) {
    // Un negocio suspendido o archivado no puede operar.
    if (m.businessStatus !== "ACTIVE") return isSuperAdmin(actor) && SUPER_ADMIN_PERMISSIONS.has(permission);
    // Prueba o suscripción vencida: el personal no opera (ni lee) hasta que se pague.
    if (isSubscriptionBlocked(actor, m)) return false;
    if (roleHas(m.role, permission)) return true;
  }
  return isSuperAdmin(actor) && SUPER_ADMIN_PERMISSIONS.has(permission);
}

/**
 * Verifica el permiso. Si el actor no tiene relación alguna con el negocio se responde
 * NOT_FOUND (no se revela la existencia de recursos de otros tenants).
 */
export function assertPermission(actor: StaffActor, permission: Permission, businessId: string): void {
  if (can(actor, permission, businessId)) return;
  const m = membershipFor(actor, businessId);
  if (!m && !isSuperAdmin(actor)) throw errors.notFound("El negocio");
  // Código propio para que la UI muestre la pantalla de pago en vez de un error genérico.
  if (m && isSubscriptionBlocked(actor, m)) throw errors.subscriptionExpired();
  throw errors.forbidden();
}

export function assertSuperAdmin(actor: StaffActor): void {
  if (!isSuperAdmin(actor)) throw errors.forbidden();
}

/** Roles que un rol puede asignar al invitar. */
export function assignableRoles(role: MembershipRole | "SUPER_ADMIN"): MembershipRole[] {
  switch (role) {
    case "SUPER_ADMIN":
      return ["OWNER", "MANAGER", "EMPLOYEE"];
    case "OWNER":
      return ["MANAGER", "EMPLOYEE"];
    case "MANAGER":
      return ["EMPLOYEE"];
    default:
      return [];
  }
}
