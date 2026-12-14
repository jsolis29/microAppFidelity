import { describe, expect, it } from "vitest";
import { businessMobileHrefs, mobileNavItems } from "@/components/shell/nav-items";

const base = "/panel/demo";
const item = (path: string, primary = false) => ({ href: `${base}${path}`, primary });
/** Mismo orden que el menú lateral del panel (layout). */
const panelNav = (barbershop: boolean) => [
  item(""),
  item("/escanear", true),
  ...(barbershop ? [item("/agenda")] : []),
  item("/clientes"),
  item("/tarjetas"),
  item("/programas"),
  ...(barbershop ? [item("/barberia")] : []),
  item("/reportes"),
  item("/equipo"),
  item("/qr"),
  item("/actividad"),
  item("/configuracion"),
];
const paths = (xs: { href: string }[]) => xs.map((x) => x.href.slice(base.length) || "/");

describe("barra inferior del celular", () => {
  it("barbería: Inicio, Agenda, Escanear (centro), Clientes + Más", () => {
    const r = mobileNavItems(panelNav(true), businessMobileHrefs(base, true));
    expect(paths(r.items)).toEqual(["/", "/agenda", "/escanear", "/clientes"]);
    expect(r.more).toBe(true);
  });

  it("sin barbería: Inicio, Clientes, Escanear (centro), Programas + Más", () => {
    const r = mobileNavItems(panelNav(false), businessMobileHrefs(base, false));
    expect(paths(r.items)).toEqual(["/", "/clientes", "/escanear", "/programas"]);
    expect(r.more).toBe(true);
  });

  it("sin permiso de escanear se completa con el siguiente del menú", () => {
    const nav = panelNav(false).filter((n) => !n.primary);
    const r = mobileNavItems(nav, businessMobileHrefs(base, false));
    expect(paths(r.items)).toEqual(["/", "/clientes", "/programas", "/tarjetas"]);
    expect(r.more).toBe(true);
  });

  it("si el menú cabe en 5 casillas se muestra completo, sin Más (super admin)", () => {
    const nav = ["/admin", "/admin/negocios", "/admin/usuarios", "/admin/auditoria", "/admin/configuracion"].map((href) => ({ href }));
    const r = mobileNavItems(nav);
    expect(r.items.map((x) => x.href)).toEqual(nav.map((x) => x.href));
    expect(r.more).toBe(false);
  });

  it("no modifica el menú original", () => {
    const nav = panelNav(true);
    const copy = JSON.stringify(nav);
    mobileNavItems(nav, businessMobileHrefs(base, true));
    expect(JSON.stringify(nav)).toBe(copy);
  });
});
