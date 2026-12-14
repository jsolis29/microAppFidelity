import { describe, expect, it } from "vitest";
import { assertPermission, assignableRoles, can, PERMISSIONS, type MembershipInfo, type StaffActor } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";

const BIZ = "biz-1";
const OTHER = "biz-2";

function actor(role: MembershipInfo["role"] | null, opts: { superAdmin?: boolean; status?: MembershipInfo["businessStatus"] } = {}): StaffActor {
  return {
    kind: "staff",
    userId: "u",
    sessionId: "s",
    email: "u@x.test",
    name: "U",
    platformRole: opts.superAdmin ? "SUPER_ADMIN" : "USER",
    memberships: role
      ? [{ membershipId: "m", businessId: BIZ, businessSlug: "b", businessName: "B", businessStatus: opts.status ?? "ACTIVE", role }]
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
    expect(allowed.sort()).toEqual(["appointment:manage", "appointment:read", "card:read", "customer:read", "reward:redeem", "stamp:create"]);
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

  it("anular asistencia: solo propietario y administrador (no el empleado ni el super admin)", () => {
    expect(can(actor("OWNER"), "attendance:void", BIZ)).toBe(true);
    expect(can(actor("MANAGER"), "attendance:void", BIZ)).toBe(true);
    expect(can(actor("EMPLOYEE"), "attendance:void", BIZ)).toBe(false);
    expect(can(actor(null, { superAdmin: true }), "attendance:void", OTHER)).toBe(false);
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

describe("assignableRoles", () => {
  it("nadie puede asignar un rol igual o superior al propio (salvo el super admin)", () => {
    expect(assignableRoles("SUPER_ADMIN")).toEqual(["OWNER", "MANAGER", "EMPLOYEE"]);
    expect(assignableRoles("OWNER")).toEqual(["MANAGER", "EMPLOYEE"]);
    expect(assignableRoles("MANAGER")).toEqual(["EMPLOYEE"]);
    expect(assignableRoles("EMPLOYEE")).toEqual([]);
  });
});
