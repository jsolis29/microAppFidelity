import { describe, expect, it } from "vitest";
import { buildRobots, buildSitemap } from "@/server/modules/website/seo";

const APP = "https://miclubcr.com";

describe("SEO: robots según el host", () => {
  it("plataforma: permite la home, bloquea áreas privadas y apunta a su sitemap", () => {
    const r = buildRobots("miclubcr.com", APP, undefined, false);
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.allow).toBe("/");
    for (const path of ["/panel/", "/admin/", "/cuenta", "/mis-tarjetas", "/api/", "/n/", "/t/"]) {
      expect(rule.disallow).toContain(path);
    }
    expect(r.sitemap).toBe(`${APP}/sitemap.xml`);
    expect(r.host).toBe(APP);
  });

  it("dominio de negocio con sitio activo: permite todo y apunta a su propio sitemap", () => {
    const r = buildRobots("esteticapatitos.com", APP, undefined, true);
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.allow).toBe("/");
    expect(rule.disallow).toBeUndefined();
    expect(r.sitemap).toBe("https://esteticapatitos.com/sitemap.xml");
    expect(r.host).toBe("https://esteticapatitos.com");
  });

  it("dominio apuntado aquí sin sitio activo: no indexar nada", () => {
    const r = buildRobots("desconocido.com", APP, undefined, false);
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.disallow).toBe("/");
    expect(r.sitemap).toBeUndefined();
  });
});

describe("SEO: sitemap según el host", () => {
  it("plataforma: home + páginas legales con el dominio canónico", () => {
    const urls = buildSitemap("miclubcr.com", APP, undefined, false).map((e) => e.url);
    expect(urls).toContain(`${APP}/`);
    expect(urls).toContain(`${APP}/legal/terminos`);
    expect(urls).toContain(`${APP}/legal/privacidad`);
  });

  it("dominio de negocio con sitio activo: solo su home en su dominio", () => {
    const urls = buildSitemap("esteticapatitos.com", APP, undefined, true).map((e) => e.url);
    expect(urls).toEqual(["https://esteticapatitos.com/"]);
  });

  it("dominio de negocio sin sitio activo: sitemap vacío", () => {
    expect(buildSitemap("desconocido.com", APP, undefined, false)).toEqual([]);
  });
});
