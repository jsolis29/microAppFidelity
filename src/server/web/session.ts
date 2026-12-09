import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isSuperAdmin, type CustomerActor, type MembershipInfo, type StaffActor } from "@/server/auth/rbac";
import { resolveCustomerActor, resolveStaffActor } from "@/server/auth/session-store";
import type { RequestContext } from "@/server/lib/request-context";

const secure = process.env.NODE_ENV === "production";
// Prefijo __Host-: el navegador exige Secure, Path=/ y sin Domain (no se puede fijar desde subdominios).
export const STAFF_COOKIE = secure ? "__Host-sc_staff" : "sc_staff";
export const CUSTOMER_COOKIE = secure ? "__Host-sc_customer" : "sc_customer";

export async function setSessionCookie(name: string, token: string, expiresAt: Date) {
  (await cookies()).set(name, token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires: expiresAt });
}

export async function clearSessionCookie(name: string) {
  (await cookies()).delete(name);
}

/** Actor del personal para esta petición (memoizado por render). */
export const getStaffActor = cache(async (): Promise<StaffActor | null> => {
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  return token ? resolveStaffActor(token) : null;
});

export const getCustomerActor = cache(async (): Promise<CustomerActor | null> => {
  const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  return token ? resolveCustomerActor(token) : null;
});

export async function requireStaff(): Promise<StaffActor> {
  const actor = await getStaffActor();
  if (!actor) redirect("/entrar");
  return actor;
}

export async function requireSuperAdmin(): Promise<StaffActor> {
  const actor = await requireStaff();
  if (!isSuperAdmin(actor)) redirect("/panel");
  return actor;
}

export interface BusinessContext {
  actor: StaffActor;
  businessId: string;
  businessSlug: string;
  businessName: string;
  role: MembershipInfo["role"] | "SUPER_ADMIN";
  status: MembershipInfo["businessStatus"];
}

/**
 * Resuelve el negocio de la URL (/panel/[slug]) contra las membresías del usuario.
 * El businessId usado en los servicios sale de aquí, nunca de un campo del formulario.
 */
export async function requireBusiness(slug: string): Promise<BusinessContext> {
  const actor = await requireStaff();
  const m = actor.memberships.find((x) => x.businessSlug === slug);
  if (m) {
    return { actor, businessId: m.businessId, businessSlug: m.businessSlug, businessName: m.businessName, role: m.role, status: m.businessStatus };
  }
  if (isSuperAdmin(actor)) {
    const { getPublicBusinessBySlugAnyStatus } = await import("./lookup");
    const b = await getPublicBusinessBySlugAnyStatus(slug);
    if (b) return { actor, businessId: b.id, businessSlug: b.slug, businessName: b.name, role: "SUPER_ADMIN", status: b.status };
  }
  return notFound();
}

export async function requestContext(): Promise<RequestContext> {
  const h = await headers();
  // Tras un proxy de confianza (Vercel, Nginx, Fly) la IP real es la primera de X-Forwarded-For.
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return { ip: forwarded || h.get("x-real-ip") || null, userAgent: h.get("user-agent") };
}
