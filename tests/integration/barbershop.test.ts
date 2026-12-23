import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase, disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import type { StaffActor } from "@/server/auth/rbac";
import {
  createCatalogService,
  createProfessional,
  getAppointmentsOverride,
  getBarbershopCatalog,
  isBarbershopEnabledFor,
  setAppointmentsOverride,
  setCatalogServiceActive,
  setProfessionalActive,
  updateCatalogService,
  updateProfessional,
} from "@/server/modules/barbershop/service";
import { actorFor, addMember, createTenantWithStaff, createTestBusiness, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const corte = { name: "Corte", description: "Corte clásico", durationMinutes: "30", price: "7500" };

describe("Barbería: catálogo de barberos y servicios", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let manager: StaffActor;

  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Barbería Central", category: "BARBERSHOP" });
    const u = await createTestUser();
    await addMember(t.business.id, u.id, "MANAGER");
    manager = await actorFor(u.id);
  });

  it("el propietario crea, edita, desactiva y reactiva un barbero (con auditoría)", async () => {
    const p = await createProfessional(t.owner, t.business.id, { name: "  Carlos  " }, ctx);
    expect(p).toMatchObject({ name: "Carlos", active: true, sortOrder: 0, businessId: t.business.id });

    const edited = await updateProfessional(t.owner, t.business.id, p.id, { name: "Carlos R.", sortOrder: "2" }, ctx);
    expect(edited).toMatchObject({ name: "Carlos R.", sortOrder: 2 });

    await setProfessionalActive(t.owner, t.business.id, p.id, { active: false }, ctx);
    let catalog = await getBarbershopCatalog(t.employee, t.business.id);
    expect(catalog.professionals.find((x) => x.id === p.id)?.active).toBe(false);

    await setProfessionalActive(t.owner, t.business.id, p.id, { active: "true" }, ctx);
    catalog = await getBarbershopCatalog(t.employee, t.business.id);
    expect(catalog.professionals.find((x) => x.id === p.id)?.active).toBe(true);

    const actions = await withTenant(t.business.id, (tx) =>
      tx.auditLog.findMany({ where: { entityId: p.id }, orderBy: { createdAt: "asc" }, select: { action: true } }),
    );
    expect(actions.map((a) => a.action)).toEqual([
      "professional.created",
      "professional.updated",
      "professional.deactivated",
      "professional.activated",
    ]);
  });

  it("el administrador gestiona servicios: precio en centavos y moneda del negocio", async () => {
    const s = await createCatalogService(manager, t.business.id, corte, ctx);
    expect(s).toMatchObject({ name: "Corte", durationMinutes: 30, priceCents: 750_000, active: true });

    const edited = await updateCatalogService(manager, t.business.id, s.id, { ...corte, durationMinutes: "45", price: "8000,50" }, ctx);
    expect(edited).toMatchObject({ durationMinutes: 45, priceCents: 800_050 });

    await setCatalogServiceActive(manager, t.business.id, s.id, { active: false }, ctx);
    const catalog = await getBarbershopCatalog(t.employee, t.business.id);
    expect(catalog.currency).toBe(t.business.currency);
    expect(catalog.services.find((x) => x.id === s.id)).toMatchObject({ active: false, priceCents: 800_050 });
  });

  it("el precio es opcional: vacío u omitido se guarda sin precio, y al editar se puede quitar", async () => {
    const pkg = await createCatalogService(t.owner, t.business.id, { name: "Sesión de paquete", durationMinutes: "60", price: "" }, ctx);
    expect(pkg.priceCents).toBeNull();
    const omitted = await createCatalogService(t.owner, t.business.id, { name: "Sin precio", durationMinutes: "30" }, ctx);
    expect(omitted.priceCents).toBeNull();

    const priced = await updateCatalogService(t.owner, t.business.id, pkg.id, { name: "Sesión de paquete", durationMinutes: "60", price: "15000" }, ctx);
    expect(priced.priceCents).toBe(1_500_000);
    const cleared = await updateCatalogService(t.owner, t.business.id, pkg.id, { name: "Sesión de paquete", durationMinutes: "60", price: "  " }, ctx);
    expect(cleared.priceCents).toBeNull();
  });

  it("no permite dos servicios con el mismo nombre (sin distinguir mayúsculas)", async () => {
    await createCatalogService(t.owner, t.business.id, { ...corte, name: "Barba" }, ctx);
    await expect(createCatalogService(t.owner, t.business.id, { ...corte, name: " barba " }, ctx)).rejects.toMatchObject({
      code: "CONFLICT",
      fieldErrors: { name: expect.any(Array) },
    });
  });

  it("valida duración, precio y nombre", async () => {
    for (const bad of [
      { ...corte, name: "Dur1", durationMinutes: "3" },
      { ...corte, name: "Dur2", durationMinutes: "481" },
      { ...corte, name: "Dur3", durationMinutes: "32" },
      { ...corte, name: "Precio1", price: "-5" },
      { ...corte, name: "Precio2", price: "1.234,50" },
      { ...corte, name: "   " },
      { ...corte, name: "x".repeat(81) },
    ]) {
      await expect(createCatalogService(t.owner, t.business.id, bad, ctx), JSON.stringify(bad)).rejects.toMatchObject({ code: "VALIDATION" });
    }
    await expect(createProfessional(t.owner, t.business.id, { name: "" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("las restricciones CHECK de la base rechazan valores inválidos aunque se salte la validación", async () => {
    const base = { businessId: t.business.id, name: "Directo", priceCents: 100, durationMinutes: 30 };
    for (const data of [
      { ...base, durationMinutes: 4 },
      { ...base, durationMinutes: 481 },
      { ...base, durationMinutes: 33 },
      { ...base, priceCents: -1 },
      { ...base, name: "   " },
    ]) {
      await expect(withTenant(t.business.id, (tx) => tx.catalogService.create({ data })), JSON.stringify(data)).rejects.toThrow();
    }
    await expect(
      withTenant(t.business.id, (tx) => tx.professional.create({ data: { businessId: t.business.id, name: " " } })),
    ).rejects.toThrow();
  });

  it("el empleado ve el catálogo pero no puede gestionarlo (FORBIDDEN)", async () => {
    await expect(getBarbershopCatalog(t.employee, t.business.id)).resolves.toBeDefined();
    await expect(createProfessional(t.employee, t.business.id, { name: "X" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createCatalogService(t.employee, t.business.id, corte, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const [p] = (await getBarbershopCatalog(t.owner, t.business.id)).professionals;
    await expect(setProfessionalActive(t.employee, t.business.id, p!.id, { active: false }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("otro negocio no ve ni modifica el catálogo (NOT_FOUND), ni pasando el businessId ajeno", async () => {
    const other = await createTenantWithStaff({ category: "BARBERSHOP" });
    const p = await createProfessional(t.owner, t.business.id, { name: "Solo mío" }, ctx);
    const s = await createCatalogService(t.owner, t.business.id, { ...corte, name: "Exclusivo" }, ctx);

    await expect(getBarbershopCatalog(other.owner, t.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createProfessional(other.owner, t.business.id, { name: "Intruso" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // IDs ajenos usados dentro del negocio propio: no existen para él.
    await expect(updateProfessional(other.owner, other.business.id, p.id, { name: "Hack" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setCatalogServiceActive(other.owner, other.business.id, s.id, { active: false }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateCatalogService(other.owner, other.business.id, s.id, corte, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });

    const otherCatalog = await getBarbershopCatalog(other.owner, other.business.id);
    expect(otherCatalog.professionals).toHaveLength(0);
    expect(otherCatalog.services).toHaveLength(0);
    const mine = await getBarbershopCatalog(t.owner, t.business.id);
    expect(mine.professionals.find((x) => x.id === p.id)?.name).toBe("Solo mío");
    expect(mine.services.find((x) => x.id === s.id)?.active).toBe(true);
  });
});

describe("Barbería: activación del módulo", () => {
  it("un negocio que no es barbería recibe NOT_FOUND y no ve la entrada del menú", async () => {
    const cafe = await createTenantWithStaff({ category: "CAFE" });
    expect(await isBarbershopEnabledFor(cafe.owner, cafe.business.id)).toBe(false);
    await expect(getBarbershopCatalog(cafe.owner, cafe.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createProfessional(cafe.owner, cafe.business.id, { name: "X" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createCatalogService(cafe.owner, cafe.business.id, corte, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("solo el super admin fija la anulación; true activa una cafetería y false apaga una barbería", async () => {
    const cafe = await createTenantWithStaff({ category: "CAFE" });
    const barber = await createTenantWithStaff({ category: "BARBERSHOP" });
    const sa = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);

    await expect(setAppointmentsOverride(cafe.owner, cafe.business.id, { mode: "on" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setAppointmentsOverride(sa, cafe.business.id, { mode: "maybe" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });

    await setAppointmentsOverride(sa, cafe.business.id, { mode: "on" }, ctx);
    expect(await getAppointmentsOverride(sa, cafe.business.id)).toEqual({ mode: "on", enabled: true });
    expect(await isBarbershopEnabledFor(cafe.owner, cafe.business.id)).toBe(true);
    await expect(createProfessional(cafe.owner, cafe.business.id, { name: "Ana" }, ctx)).resolves.toMatchObject({ name: "Ana" });

    expect(await isBarbershopEnabledFor(barber.owner, barber.business.id)).toBe(true);
    await setAppointmentsOverride(sa, barber.business.id, { mode: "off" }, ctx);
    expect(await isBarbershopEnabledFor(barber.owner, barber.business.id)).toBe(false);
    await expect(getBarbershopCatalog(barber.owner, barber.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    await setAppointmentsOverride(sa, barber.business.id, { mode: "auto" }, ctx);
    expect(await getAppointmentsOverride(sa, barber.business.id)).toEqual({ mode: "auto", enabled: true });

    const audit = await withPlatform((tx) =>
      tx.auditLog.count({ where: { businessId: barber.business.id, action: "business.appointments_override" } }),
    );
    expect(audit).toBe(2);
  });

  it("el dueño no puede cambiar la anulación desde los ajustes del negocio", async () => {
    const cafe = await createTenantWithStaff({ category: "CAFE" });
    await expect(setAppointmentsOverride(cafe.owner, cafe.business.id, { mode: "on" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await isBarbershopEnabledFor(cafe.owner, cafe.business.id)).toBe(false);
  });
});

describe("Barbería: RLS en las tablas nuevas", () => {
  it("sin contexto no se ve nada y con contexto solo las filas del negocio", async () => {
    const a = await createTestBusiness({ category: "BARBERSHOP" });
    const b = await createTestBusiness({ category: "BARBERSHOP" });
    await withPlatform(async (tx) => {
      await tx.professional.create({ data: { businessId: a.id, name: "A1" } });
      await tx.professional.create({ data: { businessId: b.id, name: "B1" } });
      await tx.catalogService.create({ data: { businessId: a.id, name: "Corte A", durationMinutes: 30, priceCents: 0 } });
      await tx.catalogService.create({ data: { businessId: b.id, name: "Corte B", durationMinutes: 30, priceCents: 0 } });
    });

    expect(await prismaBase().professional.count()).toBe(0);
    expect(await prismaBase().catalogService.count()).toBe(0);

    const seen = await withTenant(a.id, async (tx) => ({
      professionals: await tx.professional.findMany({ select: { businessId: true } }),
      services: await tx.catalogService.findMany({ select: { businessId: true } }),
    }));
    expect(seen.professionals.map((x) => x.businessId)).toEqual([a.id]);
    expect(seen.services.map((x) => x.businessId)).toEqual([a.id]);
  });

  it("no permite escribir filas de otro negocio aunque el código lo intente", async () => {
    const a = await createTestBusiness({ category: "BARBERSHOP" });
    const b = await createTestBusiness({ category: "BARBERSHOP" });
    await expect(withTenant(a.id, (tx) => tx.professional.create({ data: { businessId: b.id, name: "Intruso" } }))).rejects.toThrow();
    await expect(
      withTenant(a.id, (tx) => tx.catalogService.create({ data: { businessId: b.id, name: "Intruso", durationMinutes: 30, priceCents: 0 } })),
    ).rejects.toThrow();
    const bRow = await withPlatform((tx) => tx.professional.create({ data: { businessId: b.id, name: "B" } }));
    const moved = await withTenant(a.id, (tx) => tx.professional.updateMany({ where: { id: bRow.id }, data: { name: "Hack" } }));
    expect(moved.count).toBe(0);
  });
});
