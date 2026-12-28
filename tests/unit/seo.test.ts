import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

describe("SEO: robots y sitemap usan el dominio canónico (APP_URL)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("robots permite la home, bloquea áreas privadas y apunta al sitemap", () => {
    vi.stubEnv("APP_URL", "https://miclubcr.com");
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.allow).toBe("/");
    // Nada de panel, admin, cuentas, tarjetas de clientes ni API en el índice.
    for (const path of ["/panel/", "/admin/", "/cuenta", "/mis-tarjetas", "/api/", "/n/", "/t/"]) {
      expect(rule.disallow).toContain(path);
    }
    expect(r.sitemap).toBe("https://miclubcr.com/sitemap.xml");
    expect(r.host).toBe("https://miclubcr.com");
  });

  it("sitemap lista las páginas públicas con el dominio canónico", () => {
    vi.stubEnv("APP_URL", "https://miclubcr.com");
    const urls = sitemap().map((e) => e.url);
    expect(urls).toContain("https://miclubcr.com/");
    expect(urls).toContain("https://miclubcr.com/legal/terminos");
    expect(urls).toContain("https://miclubcr.com/legal/privacidad");
  });
});
