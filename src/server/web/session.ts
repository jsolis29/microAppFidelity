import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isSubscriptionBlocked, isSuperAdmin, type CustomerActor, type MembershipInfo, type StaffActor } from "@/server/auth/rbac";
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
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  /** Prueba o suscripción vencida: el personal solo ve la pantalla de pago (nunca el SUPER_ADMIN). */
  subscriptionBlocked: boolean;
}

/** Página a la que se envía al personal de un negocio con la suscripción vencida. */
export const subscriptionPath = (slug: string) => `/panel/${slug}/suscripcion`;

/**
 * Resuelve el negocio de la URL (/panel/[slug]) contra las membresías del usuario.
 * El businessId usado en los servicios sale de aquí, nunca de un campo del formulario.
 *
 * Si la suscripción venció, redirige a la pantalla de pago (salvo `allowExpired`, que usan el
 * layout y esa misma página). Los servicios además rechazan con SUBSCRIPTION_EXPIRED.
 */
export async function requireBusiness(slug: string, opts: { allowExpired?: boolean } = {}): Promise<BusinessContext> {
  const actor = await requireStaff();
  const m = actor.memberships.find((x) => x.businessSlug === slug);
  if (m) {
    const subscriptionBlocked = isSubscriptionBlocked(actor, m);
    if (subscriptionBlocked && !opts.allowExpired) redirect(subscriptionPath(m.businessSlug));
    return {
      actor,
      businessId: m.businessId,
      businessSlug: m.businessSlug,
      businessName: m.businessName,
      role: m.role,
      status: m.businessStatus,
      trialEndsAt: m.trialEndsAt,
      paidUntil: m.paidUntil,
      subscriptionBlocked,
    };
  }
  if (isSuperAdmin(actor)) {
    const { getPublicBusinessBySlugAnyStatus } = await import("./lookup");
    const b = await getPublicBusinessBySlugAnyStatus(slug);
    if (b) return { actor, businessId: b.id, businessSlug: b.slug, businessName: b.name, role: "SUPER_ADMIN", status: b.status, trialEndsAt: b.trialEndsAt, paidUntil: b.paidUntil, subscriptionBlocked: false };
  }
  return notFound();
}

export async function requestContext(): Promise<RequestContext> {
  const h = await headers();
  // Tras un proxy de confianza (Vercel, Nginx, Fly) la IP real es la primera de X-Forwarded-For.
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return { ip: forwarded || h.get("x-real-ip") || null, userAgent: h.get("user-agent") };
}
