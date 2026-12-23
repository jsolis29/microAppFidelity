import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform } from "@/server/db/tenant";
import { setBookingLink } from "@/server/modules/barbershop/booking-link";
import { setAppointmentsOverride } from "@/server/modules/barbershop/service";
import {
  getPublicSite,
  getSiteIconSource,
  getWebsiteForAdmin,
  getWebsiteForPanel,
  isWebsiteEnabledFor,
  setWebsiteSettings,
  updateWebsiteContent,
} from "@/server/modules/website/service";
import type { StaffActor } from "@/server/auth/rbac";
import { actorFor, createActiveProgram, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

/** Dominio único por prueba (la base de pruebas se comparte entre archivos). */
const domain = (name: string) => `${name}-${randomUUID().slice(0, 8)}.com`;
const auditCount = (businessId: string, action: string) =>
  withPlatform((tx) => tx.auditLog.count({ where: { businessId, action } }));

let sa: StaffActor;
beforeAll(async () => {
  sa = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
});

describe("activar el sitio web", () => {
  it("solo el super admin lo activa, con el dominio normalizado, y queda en la auditoría", async () => {
    const t = await createTenantWithStaff({ category: "BEAUTY_SALON", name: "Estética Patitos" });
    const d = domain("esteticapatitos");

    await expect(setWebsiteSettings(t.owner, t.business.id, { enabled: "on", domain: d }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getWebsiteForAdmin(t.owner, t.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateWebsiteContent(t.owner, t.business.id, { heroTitle: "x" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(await getWebsiteForAdmin(sa, t.business.id)).toMatchObject({ enabled: false, domain: null, template: "clasica" });
    await setWebsiteSettings(sa, t.business.id, { enabled: "on", domain: `https://www.${d.toUpperCase()}/` }, ctx);
    const after = await getWebsiteForAdmin(sa, t.business.id);
    expect(after).toMatchObject({ enabled: true, domain: d, template: "clasica" });
    expect(after.previewUrl).toMatch(new RegExp(`/sitio/${t.business.slug}$`));
    expect(await auditCount(t.business.id, "business.website_updated")).toBe(1);
  });

  it("valida el dominio y la plantilla, y un dominio identifica a un solo negocio", async () => {
    const uno = await createTenantWithStaff();
    const dos = await createTenantWithStaff();
    const d = domain("compartido");

    await expect(setWebsiteSettings(sa, uno.business.id, { domain: "localhost" }, ctx)).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { domain: expect.any(Array) } });
    await expect(setWebsiteSettings(sa, uno.business.id, { template: "inexistente" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setWebsiteSettings(sa, randomUUID(), { enabled: "on" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });

    await setWebsiteSettings(sa, uno.business.id, { enabled: "on", domain: d }, ctx);
    await expect(setWebsiteSettings(sa, dos.business.id, { enabled: "on", domain: `www.${d}` }, ctx)).rejects.toMatchObject({
      code: "CONFLICT",
      fieldErrors: { domain: ["Ese dominio ya lo usa otro negocio."] },
    });
    expect((await getWebsiteForAdmin(sa, dos.business.id)).domain).toBeNull();

    // Quitar el dominio lo libera para otro negocio.
    await setWebsiteSettings(sa, uno.business.id, { enabled: "on" }, ctx);
    await setWebsiteSettings(sa, dos.business.id, { enabled: "on", domain: d }, ctx);
    expect((await getWebsiteForAdmin(sa, dos.business.id)).domain).toBe(d);
  });

  it("la base rechaza un dominio sin normalizar aunque se escriba saltándose el servicio", async () => {
    const t = await createTenantWithStaff();
    await expect(
      withPlatform((tx) => tx.businessSettings.upsert({ where: { businessId: t.business.id }, create: { businessId: t.business.id, websiteDomain: "WWW.Mal.com" }, update: { websiteDomain: "WWW.Mal.com" } })),
    ).rejects.toThrow(/website_domain_chk/);
  });
});

describe("contenido", () => {
  it("se guarda validado; los errores de servicios caen en su campo", async () => {
    const t = await createTenantWithStaff();
    await expect(updateWebsiteContent(sa, t.business.id, { servicesText: `Bien\n${"x".repeat(81)}` }, ctx)).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { servicesText: [expect.stringMatching(/^Servicio 2:/)] },
    });
    await updateWebsiteContent(
      sa,
      t.business.id,
      { heroTitle: "Bienvenida", servicesText: "Limpieza facial | ₡15 000 | 60 min\nManicure", whatsapp: "+506 8888 7777", showLoyalty: "on" },
      ctx,
    );
    expect((await getWebsiteForAdmin(sa, t.business.id)).content).toEqual({
      heroTitle: "Bienvenida",
      services: [{ name: "Limpieza facial", price: "₡15 000", description: "60 min" }, { name: "Manicure" }],
      whatsapp: "50688887777",
      showLoyalty: true,
      showBooking: false,
    });
    expect(await auditCount(t.business.id, "business.website_content_updated")).toBe(1);
  });
});

describe("panel del negocio", () => {
  it("el menú y la página aparecen solo con el sitio activo y para quien administra el negocio", async () => {
    const t = await createTenantWithStaff();
    expect(await isWebsiteEnabledFor(t.owner, t.business.id)).toBe(false);
    await expect(getWebsiteForPanel(t.owner, t.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    await setWebsiteSettings(sa, t.business.id, { enabled: "on" }, ctx);
    expect(await isWebsiteEnabledFor(t.owner, t.business.id)).toBe(true);
    expect(await getWebsiteForPanel(t.owner, t.business.id)).toMatchObject({ domain: null, domainUrl: null });
    expect(await isWebsiteEnabledFor(t.employee, t.business.id)).toBe(false);
    await expect(getWebsiteForPanel(t.employee, t.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const d = domain("panel");
    await setWebsiteSettings(sa, t.business.id, { enabled: "on", domain: d }, ctx);
    expect(await getWebsiteForPanel(t.owner, t.business.id)).toMatchObject({ domain: d, domainUrl: `https://${d}` });

    // Para el dueño de otro negocio, este negocio no existe.
    const otro = await createTenantWithStaff();
    expect(await isWebsiteEnabledFor(otro.owner, t.business.id)).toBe(false);
    await expect(getWebsiteForPanel(otro.owner, t.business.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("ícono del sitio", () => {
  it("sale del negocio del sitio (logo, nombre y color) con las mismas reglas que la página", async () => {
    const t = await createTenantWithStaff({ name: "Ñandú Spa" });
    const d = domain("nandu");
    await setWebsiteSettings(sa, t.business.id, { domain: d }, ctx);
    expect(await getSiteIconSource(d)).toBeNull();

    await setWebsiteSettings(sa, t.business.id, { enabled: "on", domain: d }, ctx);
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { logoKey: `b/${t.business.id}/logo-abc.png`, primaryColor: "#b85862" } }));
    const expected = { name: "Ñandú Spa", primaryColor: "#b85862", imageKey: `b/${t.business.id}/logo-abc.png` };
    expect(await getSiteIconSource(d)).toEqual(expected);
    expect(await getSiteIconSource(t.business.slug)).toEqual(expected);
    // Con ícono cuadrado, ese va primero.
    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { iconKey: `b/${t.business.id}/icon-xyz.png` } }));
    expect(await getSiteIconSource(d)).toMatchObject({ imageKey: `b/${t.business.id}/icon-xyz.png` });
    expect(await getSiteIconSource(domain("nadie"))).toBeNull();

    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { status: "SUSPENDED" } }));
    expect(await getSiteIconSource(d)).toBeNull();
  });
});

describe("página pública", () => {
  it("se encuentra por dominio (con o sin www) y por slug (vista previa); apagada, suspendida o desconocida no existe", async () => {
    const t = await createTenantWithStaff({ name: "Patitos" });
    const d = domain("patitos");
    await setWebsiteSettings(sa, t.business.id, { domain: d }, ctx);
    expect(await getPublicSite(d)).toBeNull();
    expect(await getPublicSite(t.business.slug)).toBeNull();

    await setWebsiteSettings(sa, t.business.id, { enabled: "on", domain: d }, ctx);
    expect(await getPublicSite(d)).toMatchObject({ isPreview: false, domain: d, business: { name: "Patitos" } });
    expect(await getPublicSite(`www.${d}`)).toMatchObject({ business: { name: "Patitos" } });
    expect(await getPublicSite(t.business.slug)).toMatchObject({ isPreview: true, business: { name: "Patitos" } });
    expect(await getPublicSite(domain("nadie"))).toBeNull();
    expect(await getPublicSite("x")).toBeNull();

    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { status: "SUSPENDED" } }));
    expect(await getPublicSite(d)).toBeNull();
  });

  it("solo muestra datos de su negocio: sus programas activos y nada de otro", async () => {
    const uno = await createTenantWithStaff({ name: "Uno" });
    const dos = await createTenantWithStaff({ name: "Dos" });
    const programUno = await createActiveProgram(uno.owner, uno.business.id, { name: "Programa Uno" });
    const programDos = await createActiveProgram(dos.owner, dos.business.id, { name: "Programa Dos" });
    await createActiveProgram(uno.owner, uno.business.id, { name: "Borrador", status: "DRAFT" });
    const d1 = domain("uno");
    const d2 = domain("dos");
    await setWebsiteSettings(sa, uno.business.id, { enabled: "on", domain: d1 }, ctx);
    await setWebsiteSettings(sa, dos.business.id, { enabled: "on", domain: d2 }, ctx);
    await updateWebsiteContent(sa, dos.business.id, { heroTitle: "Secreto de Dos", showLoyalty: "on" }, ctx);
    await updateWebsiteContent(sa, uno.business.id, { showLoyalty: "on" }, ctx);

    const site = (await getPublicSite(d1))!;
    expect(site.programs.map((p) => p.name)).toEqual(["Programa Uno"]);
    expect(site.programs[0]!.joinUrl).toMatch(new RegExp(`/n/${uno.business.slug}/p/${programUno.id}$`));
    const json = JSON.stringify(site);
    for (const secret of [dos.business.id, dos.business.slug, programDos.id, d2, "Secreto de Dos", uno.business.id]) expect(json).not.toContain(secret);

    await updateWebsiteContent(sa, uno.business.id, { showLoyalty: undefined }, ctx);
    expect((await getPublicSite(d1))!.programs).toEqual([]);
  });

  it("agendar aparece solo con el módulo de citas y el enlace para agendar activos, y si la sección está encendida", async () => {
    const t = await createTenantWithStaff({ category: "BEAUTY_SALON" });
    const d = domain("citas");
    await setWebsiteSettings(sa, t.business.id, { enabled: "on", domain: d }, ctx);
    await updateWebsiteContent(sa, t.business.id, { showBooking: "on" }, ctx);
    expect((await getPublicSite(d))!.booking).toBeNull(); // sin enlace para agendar

    const { url } = await setBookingLink(t.owner, t.business.id, { mode: "enable" }, ctx);
    const token = url!.split("/agendar/")[1]!;
    expect((await getPublicSite(d))!.booking).toMatchObject({ token, services: [], professionals: [] });

    await updateWebsiteContent(sa, t.business.id, { showBooking: undefined }, ctx);
    expect((await getPublicSite(d))!.booking).toBeNull();

    await updateWebsiteContent(sa, t.business.id, { showBooking: "on" }, ctx);
    await setAppointmentsOverride(sa, t.business.id, { mode: "off" }, ctx);
    expect((await getPublicSite(d))!.booking).toBeNull();
  });
});
