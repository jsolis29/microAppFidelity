import { describe, expect, it } from "vitest";
import {
  groupServices,
  hostFromHeader,
  isPlatformHost,
  monogramSvg,
  normalizeDomain,
  parseServicesText,
  parseSiteKey,
  readWebsiteContent,
  servicesToText,
  siteIconImageKey,
  siteIconPath,
  siteRewritePath,
  templateOrDefault,
  websiteContentFormSchema,
  websiteSettingsSchema,
} from "@/server/modules/website/domain";

const APP = "https://app.miclubcr.com";

describe("normalizeDomain", () => {
  it.each([
    ["esteticapatitos.com", "esteticapatitos.com"],
    ["  EsteticaPatitos.COM ", "esteticapatitos.com"],
    ["https://www.esteticapatitos.com/", "esteticapatitos.com"],
    ["http://esteticapatitos.com:8080/agendar?x=1#y", "esteticapatitos.com"],
    ["www.estetica-patitos.co.cr", "estetica-patitos.co.cr"],
    ["esteticapatitos.com.", "esteticapatitos.com"],
    ["peluquería.com", "xn--peluquera-n5a.com"],
    ["citas.esteticapatitos.com", "citas.esteticapatitos.com"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizeDomain(raw)).toBe(expected);
  });

  it.each(["", "localhost", "127.0.0.1", "estetica", "-mal.com", "mal-.com", "a b.com", "user@esteticapatitos.com", "esteticapatitos.c0m", `${"a".repeat(64)}.com`])(
    "rechaza %j",
    (raw) => {
      expect(normalizeDomain(raw)).toBeNull();
    },
  );
});

describe("hosts de la plataforma", () => {
  it("lee el host de las cabeceras sin puerto y en minúsculas", () => {
    expect(hostFromHeader("EsteticaPatitos.com:443")).toBe("esteticapatitos.com");
    expect(hostFromHeader("a.com, proxy.interno")).toBe("a.com");
    expect(hostFromHeader("[::1]:3000")).toBe("[::1]");
    expect(hostFromHeader(null)).toBe("");
  });

  it("APP_URL, localhost, Amplify y PLATFORM_HOSTS son de la plataforma", () => {
    for (const h of ["app.miclubcr.com", "www.app.miclubcr.com", "localhost:3000", "127.0.0.1:3000", "[::1]:3000", "main.d1abc.amplifyapp.com", ""]) {
      expect(isPlatformHost(h, APP)).toBe(true);
    }
    expect(isPlatformHost("miclubcr.com", APP, "miclubcr.com, otro.com")).toBe(true);
    expect(isPlatformHost("esteticapatitos.com", APP, "miclubcr.com")).toBe(false);
  });

  it("con la app en el dominio raíz, un subdominio de cliente (sirius.miclubcr.com) es el sitio de ese negocio", () => {
    const ROOT = "https://miclubcr.com";
    for (const h of ["miclubcr.com", "www.miclubcr.com"]) expect(isPlatformHost(h, ROOT)).toBe(true);
    expect(isPlatformHost("sirius.miclubcr.com", ROOT)).toBe(false);
    expect(siteRewritePath("miclubcr.com", "/panel/sirius", ROOT)).toBeNull();
    expect(siteRewritePath("sirius.miclubcr.com", "/", ROOT)).toBe("/sitio/sirius.miclubcr.com");
    expect(siteRewritePath("Sirius.MiClubCR.com", "/agendar", ROOT)).toBe("/sitio/sirius.miclubcr.com/agendar");
  });
});

describe("siteRewritePath", () => {
  it("un dominio propio sirve su sitio en todas las rutas", () => {
    expect(siteRewritePath("esteticapatitos.com", "/", APP)).toBe("/sitio/esteticapatitos.com");
    expect(siteRewritePath("www.esteticapatitos.com", "/", APP)).toBe("/sitio/esteticapatitos.com");
    expect(siteRewritePath("EsteticaPatitos.com:443", "/agendar", APP)).toBe("/sitio/esteticapatitos.com/agendar");
  });

  it("en un dominio propio no se llega al panel ni al admin: quedan dentro de /sitio/<dominio>", () => {
    expect(siteRewritePath("esteticapatitos.com", "/admin", APP)).toBe("/sitio/esteticapatitos.com/admin");
    expect(siteRewritePath("esteticapatitos.com", "/panel/otro", APP)).toBe("/sitio/esteticapatitos.com/panel/otro");
    expect(siteRewritePath("esteticapatitos.com", "/sitio/otro.com", APP)).toBe("/sitio/esteticapatitos.com/sitio/otro.com");
  });

  it("los hosts de la plataforma y los que no son dominios no se reescriben", () => {
    expect(siteRewritePath("app.miclubcr.com", "/admin", APP)).toBeNull();
    expect(siteRewritePath("localhost:3000", "/", APP)).toBeNull();
    expect(siteRewritePath("10.0.0.5", "/", APP)).toBeNull();
  });
});

describe("parseSiteKey", () => {
  it("con punto es un dominio; sin punto, un slug", () => {
    expect(parseSiteKey("esteticapatitos.com")).toEqual({ domain: "esteticapatitos.com" });
    expect(parseSiteKey("www.EsteticaPatitos.com")).toEqual({ domain: "esteticapatitos.com" });
    expect(parseSiteKey("estetica-patitos")).toEqual({ slug: "estetica-patitos" });
    expect(parseSiteKey("ab")).toBeNull();
    expect(parseSiteKey("mal%E0")).toBeNull();
    expect(parseSiteKey("no..valido")).toBeNull();
  });
});

describe("contenido", () => {
  it("los servicios van uno por línea: Nombre | Precio | Descripción", () => {
    const parsed = parseServicesText("Limpieza facial | ₡15 000 | 60 minutos\n\n  Manicure  \nPedicure | | Con spa | y masaje");
    expect(parsed).toEqual([
      { name: "Limpieza facial", price: "₡15 000", description: "60 minutos" },
      { name: "Manicure", price: undefined, description: undefined },
      { name: "Pedicure", price: undefined, description: "Con spa | y masaje" },
    ]);
  });

  it("una línea con # abre un grupo; # solo lo cierra; ida y vuelta conserva los grupos", () => {
    const text = "Café negro | ₡1 000\n# Entradas\nCeviche | ₡4 500 | Pescado fresco\nPatacones\n## Postres \nFlan | ₡2 000\n#\nAgua";
    const services = websiteContentFormSchema.parse({ servicesText: text }).services;
    expect(services.map((s) => [s.name, s.category])).toEqual([
      ["Café negro", undefined],
      ["Ceviche", "Entradas"],
      ["Patacones", "Entradas"],
      ["Flan", "Postres"],
      ["Agua", undefined],
    ]);
    expect(groupServices(services).map((g) => [g.category, g.items.length])).toEqual([
      [undefined, 1],
      ["Entradas", 2],
      ["Postres", 1],
      [undefined, 1],
    ]);
    const again = websiteContentFormSchema.parse({ servicesText: servicesToText(services) }).services;
    expect(again).toEqual(services);
    expect(servicesToText(services)).toBe("Café negro | ₡1 000\n\n# Entradas\nCeviche | ₡4 500 | Pescado fresco\nPatacones\n\n# Postres\nFlan | ₡2 000\n\n#\nAgua");
  });

  it("formulario → contenido, y servicios de ida y vuelta", () => {
    const c = websiteContentFormSchema.parse({
      heroTitle: "  Estética Patitos ",
      servicesText: "Limpieza facial | ₡15 000 | 60 minutos\nManicure",
      whatsapp: "+506 8888-7777",
      instagram: "https://instagram.com/esteticapatitos/",
      facebook: "https://facebook.com/esteticapatitos",
      showLoyalty: "on",
    });
    expect(c).toMatchObject({
      heroTitle: "Estética Patitos",
      whatsapp: "50688887777",
      instagram: "esteticapatitos",
      showLoyalty: true,
      showBooking: false,
    });
    expect(servicesToText(c.services)).toBe("Limpieza facial | ₡15 000 | 60 minutos\nManicure");
  });

  it("errores del formulario: los de servicios caen en su campo con la línea", () => {
    const r = websiteContentFormSchema.safeParse({ servicesText: `Bien\n${"x".repeat(81)}`, facebook: "javascript:alert(1)", whatsapp: "123" });
    expect(r.success).toBe(false);
    const byField = Object.fromEntries(r.error!.issues.map((i) => [i.path.join("."), i.message]));
    expect(byField.servicesText).toMatch(/^Servicio 2:/);
    expect(byField.facebook).toMatch(/https/);
    expect(byField.whatsapp).toMatch(/código de país/);
  });

  it("solo enlaces https", () => {
    expect(websiteContentFormSchema.safeParse({ mapUrl: "http://maps.google.com" }).success).toBe(false);
    expect(websiteContentFormSchema.safeParse({ mapUrl: "https://maps.app.goo.gl/abc" }).success).toBe(true);
  });

  it("contenido guardado inválido o vacío → contenido vacío con secciones visibles", () => {
    expect(readWebsiteContent(null)).toEqual({ services: [], showLoyalty: true, showBooking: true });
    expect(readWebsiteContent({ services: "no es lista" })).toEqual({ services: [], showLoyalty: true, showBooking: true });
  });
});

describe("ajustes", () => {
  it("dominio vacío = sin dominio; inválido = error en el campo", () => {
    expect(websiteSettingsSchema.parse({ enabled: "on" })).toEqual({ enabled: true, domain: null, template: "clasica" });
    expect(websiteSettingsSchema.parse({ domain: "https://www.EsteticaPatitos.com/" }).domain).toBe("esteticapatitos.com");
    const r = websiteSettingsSchema.safeParse({ domain: "localhost" });
    expect(r.error?.issues[0]?.path).toEqual(["domain"]);
    expect(websiteSettingsSchema.safeParse({ template: "otra" }).success).toBe(false);
    for (const template of ["clasica", "barberia", "spa", "restaurante"]) {
      expect(websiteSettingsSchema.parse({ template }).template).toBe(template);
    }
  });

  it("una plantilla retirada cae en la clásica", () => {
    expect(templateOrDefault("retirada")).toBe("clasica");
    expect(templateOrDefault(null)).toBe("clasica");
  });
});

describe("ícono del sitio", () => {
  it("la ruta vive bajo /api (el proxy no la reescribe) y cambia con el logo", () => {
    expect(siteIconPath("estetica-patitos")).toBe("/api/sites/estetica-patitos/icon");
    expect(siteIconPath("esteticapatitos.com", { version: "b/1f2e/logo-AbC123xyz_-9.png" })).toBe("/api/sites/esteticapatitos.com/icon?v=logo-AbC123xyz_-9");
    expect(siteIconPath("estetica-patitos", { apple: true, version: "b/x/logo-1.png" })).toBe("/api/sites/estetica-patitos/icon?apple=1&v=logo-1");
    expect(siteIconPath("estetica-patitos", { version: null })).toBe("/api/sites/estetica-patitos/icon");
  });

  it("usa el ícono cuadrado del negocio; sin él, el logo; sin ninguno, nada (monograma)", () => {
    expect(siteIconImageKey({ iconKey: "b/x/icon-1.png", logoKey: "b/x/logo-1.png" })).toBe("b/x/icon-1.png");
    expect(siteIconImageKey({ iconKey: null, logoKey: "b/x/logo-1.png" })).toBe("b/x/logo-1.png");
    expect(siteIconImageKey({ iconKey: null, logoKey: null })).toBeNull();
  });

  it("sin logo: la inicial del negocio sobre su color, con texto legible y escapado", () => {
    const svg = monogramSvg("ñandú spa", "#f2b544");
    expect(svg).toContain(">Ñ</text>");
    expect(svg).toContain('fill="#f2b544"');
    expect(svg).toContain('fill="#1e1c24"'); // amarillo claro → texto oscuro
    expect(monogramSvg("Barbería", "#1d1d1f")).toContain('fill="#ffffff">B<');
    expect(monogramSvg("<script>", "#000000")).toContain(">&lt;</text>");
    expect(monogramSvg("X", "red; onload=alert(1)")).toContain('fill="#1e1c24"/>'); // color inválido → grafito
    expect(monogramSvg("X", "red; onload=alert(1)")).not.toContain("onload");
    expect(monogramSvg("   ", "#123456")).toContain(">?</text>");
  });
});

describe("siteRewritePath: favicon", () => {
  it("/favicon.ico de un dominio propio va al ícono del negocio; el de la plataforma no se toca", () => {
    expect(siteRewritePath("esteticapatitos.com", "/favicon.ico", APP)).toBe("/api/sites/esteticapatitos.com/icon");
    expect(siteRewritePath("app.miclubcr.com", "/favicon.ico", APP)).toBeNull();
  });
});

describe("siteRewritePath: robots y sitemap", () => {
  it("en un dominio propio NO se reescriben: los sirve la ruta global según el host", () => {
    expect(siteRewritePath("esteticapatitos.com", "/robots.txt", APP)).toBeNull();
    expect(siteRewritePath("esteticapatitos.com", "/sitemap.xml", APP)).toBeNull();
  });
});
