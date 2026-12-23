import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { contrast } from "@/lib/color";
import { accentOn, primaryActions, sectionLinks } from "@/landing/shared/site";
import type { PublicSite } from "@/server/modules/website/service";
import { TEMPLATE_IDS, websiteContentSchema } from "@/server/modules/website/domain";

// next/font solo funciona dentro del build de Next; en pruebas basta con un nombre de variable.
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "font-test", className: "font-test" });
  return { Oswald: font, Lora: font, Raleway: font, Playfair_Display: font, Karla: font, Bodoni_Moda: font, Jost: font };
});
// El formulario de agendar tiene sus propias pruebas; aquí solo importa dónde aparece.
vi.mock("@/app/(public)/agendar/[token]/public-booking", () => ({ PublicBooking: () => createElement("div", null, "FORMULARIO_AGENDAR") }));

const { TEMPLATES } = await import("@/landing/registry");

const full: PublicSite = {
  template: "clasica",
  isPreview: false,
  domain: "esteticapatitos.com",
  business: {
    name: "Estética Patitos",
    slug: "estetica-patitos",
    description: "Descripción del negocio",
    category: "BEAUTY_SALON",
    address: "Calle 1\nSan José",
    phone: "+506 2222 3333",
    logoKey: null,
    iconKey: null,
    primaryColor: "#3b2a20",
    secondaryColor: "#f2b544",
  },
  content: websiteContentSchema.parse({
    heroTitle: "Tu momento <script>alert(1)</script>",
    heroSubtitle: "Frase de bienvenida",
    about: "Sobre nosotros, texto propio",
    services: [
      { name: "Limpieza facial", price: "₡15 000", description: "60 minutos", category: "Faciales" },
      { name: "Masaje", price: "₡20 000", category: "Corporales" },
    ],
    hours: "Lunes a viernes: 9:00 a 18:00",
    whatsapp: "50688887777",
    instagram: "patitos",
    facebook: "https://facebook.com/patitos",
    mapUrl: "https://maps.app.goo.gl/x",
    showLoyalty: true,
    showBooking: true,
  }),
  programs: [
    { id: "p1", name: "Facial gratis", description: null, stampIcon: "💆", stampsRequired: 6, rewardDescription: "1 facial", joinUrl: "https://app.test/n/estetica-patitos/p/p1" },
  ],
  myCardsUrl: "https://app.test/mis-tarjetas",
  booking: { token: "t".repeat(32), services: [{ id: "s1", name: "Facial", durationMinutes: 60, priceCents: 1500000 }], professionals: [{ id: "pr1", name: "Ana" }], currency: "CRC", timezone: "America/Costa_Rica", today: "2026-12-22", maxDate: "2027-02-20" },
};

const minimal: PublicSite = {
  ...full,
  business: { ...full.business, description: null, address: null, phone: null },
  content: websiteContentSchema.parse({}),
  programs: [],
  booking: null,
};

const render = (id: (typeof TEMPLATE_IDS)[number], site: PublicSite) => renderToStaticMarkup(createElement(TEMPLATES[id], { site, logoUrl: null }));

describe.each(TEMPLATE_IDS)("plantilla %s", (id) => {
  it("con todo el contenido muestra cada sección, con enlaces reales", () => {
    const html = render(id, full);
    for (const text of ["Estética Patitos", "Frase de bienvenida", "Sobre nosotros, texto propio", "Limpieza facial", "₡15 000", "Masaje", "Facial gratis", "Lunes a viernes: 9:00 a 18:00"]) {
      expect(html).toContain(text);
    }
    for (const id of ['id="servicios"', 'id="tarjeta"', 'id="agendar"', 'id="contacto"']) expect(html).toContain(id);
    expect(html).toContain('href="https://app.test/n/estetica-patitos/p/p1"');
    expect(html).toContain('href="https://wa.me/50688887777"');
    expect(html).toContain('href="tel:+50622223333"');
    expect(html).toContain("FORMULARIO_AGENDAR");
    // El texto del negocio se escapa; nada de valores vacíos colados.
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toMatch(/>\s*(undefined|null)\s*</);
    // Sin next/link: los enlaces de la landing son <a> con anclas o URL absolutas.
    expect(html).not.toMatch(/href="\/(?!api\/files)/);
  });

  it("los grupos de servicios se muestran (las plantillas nuevas) o al menos sus servicios (la clásica)", () => {
    const html = render(id, full);
    if (id !== "clasica") {
      expect(html).toContain("Faciales");
      expect(html).toContain("Corporales");
    }
  });

  it("sin contenido solo queda el inicio: ninguna sección vacía ni enlaces a ellas", () => {
    const html = render(id, minimal);
    expect(html).toContain("Estética Patitos");
    for (const id of ["servicios", "tarjeta", "agendar", "contacto"]) {
      expect(html).not.toContain(`id="${id}"`);
      expect(html).not.toContain(`href="#${id}"`);
    }
    expect(html).not.toContain("FORMULARIO_AGENDAR");
  });
});

describe("helpers compartidos", () => {
  it("accentOn usa el color de marca que se lee sobre el fondo, o el de reserva", () => {
    expect(accentOn("#12100e", full, "#c8a15a")).toBe("#f2b544"); // oscuro: el ámbar, no el café
    expect(accentOn("#f7f2ec", full, "#6f8467")).toBe("#3b2a20"); // claro: el café
    const pale = { ...full, business: { ...full.business, primaryColor: "#f0f0f0", secondaryColor: "#eeeeee" } };
    expect(accentOn("#ffffff", pale, "#6f8467")).toBe("#6f8467");
    expect(contrast(accentOn("#12100e", full, "#c8a15a"), "#12100e")).toBeGreaterThanOrEqual(3);
  });

  it("primaryActions: reservar y tarjeta; sin reservas, WhatsApp o llamar; nada si no hay qué hacer", () => {
    expect(primaryActions(full, "Reservar").map((a) => a.kind)).toEqual(["book", "card"]);
    expect(primaryActions({ ...full, booking: null }, "Reservar").map((a) => a.kind)).toEqual(["whatsapp", "card"]);
    expect(primaryActions({ ...full, booking: null, content: { ...full.content, whatsapp: undefined } }, "Reservar").map((a) => a.kind)).toEqual(["call", "card"]);
    expect(primaryActions(minimal, "Reservar")).toEqual([]);
  });

  it("sectionLinks solo enlaza secciones con contenido", () => {
    expect(sectionLinks(full, { services: "Menú" }).map((x) => x.href)).toEqual(["#servicios", "#tarjeta", "#agendar", "#contacto"]);
    expect(sectionLinks(minimal, { services: "Menú" })).toEqual([]);
  });
});

describe("plantilla a la medida: sirius", () => {
  it("usa su paleta fija, legible, sin depender de los colores de marca", async () => {
    const { SIRIUS } = await import("@/landing/custom/sirius");
    expect(contrast(SIRIUS.fg, SIRIUS.bg)).toBeGreaterThanOrEqual(7);
    expect(contrast(SIRIUS.muted, SIRIUS.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(SIRIUS.goldText, SIRIUS.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(SIRIUS.goldText, SIRIUS.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", SIRIUS.rose)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(SIRIUS.fg, SIRIUS.blushStrong)).toBeGreaterThanOrEqual(4.5);
    // Con otros colores de marca, la página es la misma.
    const other = { ...full, business: { ...full.business, primaryColor: "#00ff00", secondaryColor: "#0000ff" } };
    expect(render("sirius", other)).toBe(render("sirius", full));
  });

  it("sin la barra fija de abajo en el móvil (pedido del cliente); reservar sigue en la portada", () => {
    const html = render("sirius", full);
    expect(html).not.toContain("fixed inset-x-0 bottom-0");
    expect(html).not.toContain("pb-24");
    expect(html.match(/href="#agendar"/g)?.length).toBeGreaterThanOrEqual(2); // menú de escritorio y portada
  });

  it("\"Clínica & Spa\" bajo el logo solo si no hay logo (su logo ya lo dice)", () => {
    expect(render("sirius", full)).toContain("Clínica &amp; Spa");
    const withLogo = renderToStaticMarkup(createElement(TEMPLATES.sirius, { site: full, logoUrl: "/api/files/b/x/logo-1.png" }));
    expect(withLogo).not.toContain("Clínica &amp; Spa");
    expect(withLogo).toContain('src="/api/files/b/x/logo-1.png"');
  });

  it("muestra el WhatsApp como lo escriben ellos y lo pone como botón grande", async () => {
    const { siriusPhoneLabel } = await import("@/landing/custom/sirius");
    expect(siriusPhoneLabel("50687499124")).toBe("8749-9124");
    expect(siriusPhoneLabel("5215512345678")).toBe("+5215512345678");
    expect(render("sirius", full)).toContain("8888-7777");
  });
});
