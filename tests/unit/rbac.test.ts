import { describe, expect, it } from "vitest";
import { assertPermission, assignableRoles, can, PERMISSIONS, type MembershipInfo, type StaffActor } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";

const BIZ = "biz-1";
const OTHER = "biz-2";

function actor(role: MembershipInfo["role"] | null, opts: { superAdmin?: boolean; status?: MembershipInfo["businessStatus"]; expired?: boolean } = {}): StaffActor {
  return {
    kind: "staff",
    userId: "u",
    sessionId: "s",
    email: "u@x.test",
    name: "U",
    platformRole: opts.superAdmin ? "SUPER_ADMIN" : "USER",
    memberships: role
      ? [{ membershipId: "m", businessId: BIZ, businessSlug: "b", businessName: "B", businessStatus: opts.status ?? "ACTIVE", trialEndsAt: null, paidUntil: opts.expired ? new Date(Date.now() - 1000) : new Date(Date.now() + 365 * 86_400_000), role }]
      : [],
  };
}

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e instanceof AppError ? e.code : "OTHER";
  }
}

describe("matriz de permisos", () => {
  it("el propietario tiene todos los permisos en su negocio", () => {
    for (const p of PERMISSIONS) expect(can(actor("OWNER"), p, BIZ)).toBe(true);
  });

  it("el empleado solo opera la caja", () => {
    const allowed = PERMISSIONS.filter((p) => can(actor("EMPLOYEE"), p, BIZ));
    expect(allowed.sort()).toEqual(["appointment:manage", "appointment:read", "card:read", "consent:withdraw", "customer:read", "reward:redeem", "stamp:create"]);
  });

  it("barbería: todos ven el catálogo; solo propietario y administrador lo gestionan", () => {
    for (const role of ["OWNER", "MANAGER", "EMPLOYEE"] as const) expect(can(actor(role), "appointment:read", BIZ)).toBe(true);
    expect(can(actor("OWNER"), "schedule:manage", BIZ)).toBe(true);
    expect(can(actor("MANAGER"), "schedule:manage", BIZ)).toBe(true);
    expect(can(actor("EMPLOYEE"), "schedule:manage", BIZ)).toBe(false);
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "schedule:manage", BIZ))).toBe("FORBIDDEN");
    const sa = actor(null, { superAdmin: true });
    expect(can(sa, "schedule:manage", OTHER)).toBe(true);
    expect(can(sa, "appointment:read", OTHER)).toBe(true);
    expect(can(actor("OWNER", { status: "SUSPENDED" }), "schedule:manage", BIZ)).toBe(false);
  });

  it("agenda: todos los roles del negocio agendan; el super admin no opera la agenda", () => {
    for (const role of ["OWNER", "MANAGER", "EMPLOYEE"] as const) expect(can(actor(role), "appointment:manage", BIZ)).toBe(true);
    expect(can(actor(null, { superAdmin: true }), "appointment:manage", OTHER)).toBe(false);
    expect(can(actor("EMPLOYEE", { status: "SUSPENDED" }), "appointment:manage", BIZ)).toBe(false);
  });

  it("editar el nombre del cliente: propietario y administrador (no el empleado ni el super admin)", () => {
    expect(can(actor("OWNER"), "customer:update", BIZ)).toBe(true);
    expect(can(actor("MANAGER"), "customer:update", BIZ)).toBe(true);
    expect(can(actor("EMPLOYEE"), "customer:update", BIZ)).toBe(false);
    expect(can(actor(null, { superAdmin: true }), "customer:update", OTHER)).toBe(false);
  });

  it("anular asistencia: solo propietario y administrador (no el empleado ni el super admin)", () => {
    expect(can(actor("OWNER"), "attendance:void", BIZ)).toBe(true);
    expect(can(actor("MANAGER"), "attendance:void", BIZ)).toBe(true);
    expect(can(actor("EMPLOYEE"), "attendance:void", BIZ)).toBe(false);
    expect(can(actor(null, { superAdmin: true }), "attendance:void", OTHER)).toBe(false);
  });

  it("consentimiento: propietario y administrador ven el historial; todos registran bajas; nadie da altas", () => {
    for (const role of ["OWNER", "MANAGER"] as const) expect(can(actor(role), "consent:read", BIZ)).toBe(true);
    expect(can(actor("EMPLOYEE"), "consent:read", BIZ)).toBe(false);
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "consent:read", BIZ))).toBe("FORBIDDEN");
    for (const role of ["OWNER", "MANAGER", "EMPLOYEE"] as const) expect(can(actor(role), "consent:withdraw", BIZ)).toBe(true);
    const sa = actor(null, { superAdmin: true });
    expect(can(sa, "consent:read", OTHER)).toBe(true);
    expect(can(sa, "consent:withdraw", OTHER)).toBe(false);
    expect(PERMISSIONS.some((p) => p.startsWith("consent:") && p !== "consent:read" && p !== "consent:withdraw")).toBe(false);
  });

  it("promociones: propietario y administrador gestionan; el super admin solo lee; el empleado no las ve", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(can(actor(role), "promotion:read", BIZ)).toBe(true);
      expect(can(actor(role), "promotion:manage", BIZ)).toBe(true);
    }
    expect(can(actor("EMPLOYEE"), "promotion:read", BIZ)).toBe(false);
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "promotion:manage", BIZ))).toBe("FORBIDDEN");
    const sa = actor(null, { superAdmin: true });
    expect(can(sa, "promotion:read", OTHER)).toBe(true);
    expect(can(sa, "promotion:manage", OTHER)).toBe(false);
  });

  it("lista no contactar (PRO-RN-23): solo propietario y administrador bloquean; ni el empleado ni el super admin", () => {
    for (const role of ["OWNER", "MANAGER"] as const) expect(can(actor(role), "contact:exclude", BIZ)).toBe(true);
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "contact:exclude", BIZ))).toBe("FORBIDDEN");
    expect(can(actor(null, { superAdmin: true }), "contact:exclude", OTHER)).toBe(false);
  });

  it("el administrador no ve la auditoría", () => {
    expect(can(actor("MANAGER"), "audit:read", BIZ)).toBe(false);
    expect(can(actor("MANAGER"), "stamp:adjust", BIZ)).toBe(true);
  });

  it("ningún rol tiene permisos en otro negocio", () => {
    for (const p of PERMISSIONS) expect(can(actor("OWNER"), p, OTHER)).toBe(false);
  });

  it("un negocio suspendido no puede operar", () => {
    expect(can(actor("OWNER", { status: "SUSPENDED" }), "stamp:create", BIZ)).toBe(false);
    expect(can(actor("EMPLOYEE", { status: "ARCHIVED" }), "reward:redeem", BIZ)).toBe(false);
  });

  it("el super admin gestiona cualquier negocio pero no sella ni canjea", () => {
    const sa = actor(null, { superAdmin: true });
    expect(can(sa, "program:manage", OTHER)).toBe(true);
    expect(can(sa, "stamp:create", OTHER)).toBe(false);
    expect(can(sa, "reward:redeem", OTHER)).toBe(false);
  });
});

describe("assertPermission", () => {
  it("responde NOT_FOUND sin relación con el negocio (no revela que existe)", () => {
    expect(codeOf(() => assertPermission(actor("OWNER"), "card:read", OTHER))).toBe("NOT_FOUND");
  });

  it("responde FORBIDDEN cuando es miembro sin el permiso", () => {
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "program:manage", BIZ))).toBe("FORBIDDEN");
  });

  it("no lanza con el permiso", () => {
    expect(codeOf(() => assertPermission(actor("EMPLOYEE"), "stamp:create", BIZ))).toBeUndefined();
  });
});

describe("suscripción vencida", () => {
  it("bloquea al personal de cualquier rol con SUBSCRIPTION_EXPIRED", () => {
    for (const role of ["OWNER", "MANAGER", "EMPLOYEE"] as const) {
      const a = actor(role, { expired: true });
      expect(can(a, "card:read", BIZ)).toBe(false);
      expect(codeOf(() => assertPermission(a, "stamp:create", BIZ))).toBe("SUBSCRIPTION_EXPIRED");
    }
  });

  it("no bloquea al SUPER_ADMIN, aunque sea miembro del negocio", () => {
    const a = actor("OWNER", { expired: true, superAdmin: true });
    expect(can(a, "stamp:create", BIZ)).toBe(true);
    expect(codeOf(() => assertPermission(a, "program:manage", BIZ))).toBeUndefined();
  });

  it("un negocio suspendido sigue respondiendo FORBIDDEN (la suspensión manda)", () => {
    expect(codeOf(() => assertPermission(actor("OWNER", { expired: true, status: "SUSPENDED" }), "stamp:create", BIZ))).toBe("FORBIDDEN");
  });

  it("sin relación con el negocio sigue siendo NOT_FOUND", () => {
    expect(codeOf(() => assertPermission(actor(null), "stamp:create", BIZ))).toBe("NOT_FOUND");
  });
});

describe("assignableRoles", () => {
  it("nadie puede asignar un rol igual o superior al propio (salvo el super admin)", () => {
    expect(assignableRoles("SUPER_ADMIN")).toEqual(["OWNER", "MANAGER", "EMPLOYEE"]);
    expect(assignableRoles("OWNER")).toEqual(["MANAGER", "EMPLOYEE"]);
    expect(assignableRoles("MANAGER")).toEqual(["EMPLOYEE"]);
    expect(assignableRoles("EMPLOYEE")).toEqual([]);
  });
});
