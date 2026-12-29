/**
 * Sitio web (landing) del negocio: reglas puras, sin E/S. También las usa src/proxy.ts, así que aquí no se importa
 * nada del servidor (Prisma, env, etc.).
 */
import { z } from "zod";
import { textOn } from "@/lib/color";

/** Plantillas disponibles. Cada una vive en src/landing/templates/<id> (o src/landing/custom/<id>) y se registra en src/landing/registry.ts. */
export const TEMPLATE_IDS = ["clasica", "barberia", "spa", "restaurante", "sirius"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** Igual que el CHECK de la migración 20261228000000_website. */
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Dominio tal como se guarda: minúsculas, sin protocolo, ruta, puerto, punto final ni "www.". Los dominios con
 * tildes o ñ pasan a punycode. Devuelve null si no es un dominio válido (por ejemplo una IP o "localhost").
 */
export function normalizeDomain(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s || s.includes("@") || /\s/.test(s)) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/, 1)[0]!;
  try {
    s = new URL(`http://${s}`).hostname;
  } catch {
    return null;
  }
  s = s.replace(/\.$/, "");
  if (s.startsWith("www.")) s = s.slice(4);
  if (s.length > 253 || !DOMAIN_RE.test(s)) return null;
  return s;
}

/** Host de una cabecera Host / X-Forwarded-Host: el primero de la lista, en minúsculas y sin puerto. */
export function hostFromHeader(value: string | null | undefined): string {
  const first = (value ?? "").split(",")[0]!.trim().toLowerCase();
  if (first.startsWith("[")) return first.slice(0, first.indexOf("]") + 1);
  return first.replace(/:\d+$/, "");
}

function hostnameOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * ¿Es un host de la propia plataforma (panel, admin, páginas públicas de MiClubCR)? Lo es el host de APP_URL (con
 * o sin "www."), localhost, el dominio por defecto de Amplify y los de PLATFORM_HOSTS (separados por comas).
 */
export function isPlatformHost(host: string, appUrl: string | undefined, extraHosts: string | undefined = ""): boolean {
  const h = hostFromHeader(host);
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "[::1]") return true;
  if (h.endsWith(".amplifyapp.com")) return true;
  const app = hostnameOf(appUrl);
  if (app && (h === app || h === `www.${app}`)) return true;
  return (extraHosts ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(h);
}

/**
 * Ruta interna que sirve una visita a un dominio propio: esteticapatitos.com/agendar → /sitio/esteticapatitos.com/agendar.
 * null = no reescribir (host de la plataforma o host que no es un dominio).
 */
export function siteRewritePath(host: string, pathname: string, appUrl: string | undefined, extraHosts?: string): string | null {
  if (isPlatformHost(host, appUrl, extraHosts)) return null;
  const domain = normalizeDomain(hostFromHeader(host));
  if (!domain) return null;
  // Los navegadores y buscadores piden /favicon.ico aunque la página declare su ícono: el del negocio, no el de la plataforma.
  if (pathname === "/favicon.ico") return siteIconPath(domain);
  // robots.txt y sitemap.xml los sirve la ruta global (según el host), no se reescriben al sitio del negocio.
  if (pathname === "/robots.txt" || pathname === "/sitemap.xml") return null;
  return `/sitio/${domain}${pathname === "/" ? "" : pathname}`;
}

// ───────────────────────── Ícono (favicon) ─────────────────────────

/**
 * Ícono del sitio: el logo del negocio en un cuadrado (o, sin logo, un monograma). Vive bajo /api/ para que el proxy
 * no lo reescriba y responda igual en el dominio propio. `version` (la clave del logo) cambia la URL al cambiar el
 * logo, así el navegador no se queda con el anterior.
 */
export function siteIconPath(site: string, opts: { apple?: boolean; version?: string | null } = {}): string {
  const q = new URLSearchParams();
  if (opts.apple) q.set("apple", "1");
  if (opts.version) q.set("v", opts.version.replace(/^.*\//, "").replace(/\.png$/, ""));
  const qs = q.toString();
  return `/api/sites/${encodeURIComponent(site)}/icon${qs ? `?${qs}` : ""}`;
}

/** Imagen del favicon: el ícono cuadrado del negocio (se lee mejor a 16 px) o, si no tiene, su logo. */
export function siteIconImageKey(b: { logoKey: string | null; iconKey: string | null }): string | null {
  return b.iconKey ?? b.logoKey;
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Ícono para un negocio sin logo: su inicial sobre su color principal (o grafito si el color no es válido). */
export function monogramSvg(name: string, color: string): string {
  const bg = /^#[0-9a-f]{6}$/i.test(color) ? color : "#1e1c24";
  const letter = (Array.from(name.trim().normalize("NFC"))[0] ?? "?").toLocaleUpperCase("es");
  const safe = letter.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="14" fill="${bg}"/>` +
    `<text x="32" y="44" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="36" font-weight="700" fill="${textOn(bg)}">${safe}</text>` +
    `</svg>`
  );
}

/** En /sitio/[site], un valor con punto es un dominio; sin punto, el slug del negocio (vista previa). Los slugs no llevan puntos. */
export function parseSiteKey(raw: string): { domain: string } | { slug: string } | null {
  let key: string;
  try {
    key = decodeURIComponent(raw).toLowerCase();
  } catch {
    return null;
  }
  if (key.includes(".")) {
    const domain = normalizeDomain(key);
    return domain ? { domain } : null;
  }
  return /^[a-z0-9-]{3,60}$/.test(key) ? { slug: key } : null;
}

// ───────────────────────── Contenido ─────────────────────────

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres.`)
    .optional()
    .transform((v) => (v ? v : undefined));

const httpsUrl = z
  .string()
  .trim()
  .max(500, "Máximo 500 caracteres.")
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => {
    if (!v) return true;
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  }, "Debe ser un enlace que empiece con https://");

/** Número de WhatsApp con código de país: solo dígitos (8 a 15). Acepta +, espacios, guiones y paréntesis al escribirlo. */
const whatsapp = optText(30)
  .transform((v) => (v ? v.replace(/[\s()+-]/g, "") : undefined))
  .refine((v) => v === undefined || /^\d{8,15}$/.test(v), "Escribe el número con código de país, por ejemplo 50688887777.");

/** Usuario de Instagram sin @. Acepta "@usuario", "usuario" o el enlace al perfil. */
const instagram = optText(100)
  .transform((v) => v?.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/.*$/, ""))
  .refine((v) => v === undefined || /^[A-Za-z0-9._]{1,30}$/.test(v), "Usuario de Instagram inválido.");

export const websiteServiceSchema = z.object({
  name: z.string().trim().min(1, "Falta el nombre del servicio.").max(80, "Máximo 80 caracteres."),
  price: optText(40),
  description: optText(200),
  /** Grupo al que pertenece (por ejemplo "Entradas" o "Faciales"). Sale de una línea "# Grupo" en el formulario. */
  category: optText(60),
});

export const MAX_WEBSITE_SERVICES = 60;

export const websiteContentSchema = z.object({
  heroTitle: optText(120),
  heroSubtitle: optText(300),
  about: optText(2000),
  services: z.array(websiteServiceSchema).max(MAX_WEBSITE_SERVICES, `Máximo ${MAX_WEBSITE_SERVICES} servicios.`).default([]),
  hours: optText(500),
  whatsapp,
  instagram,
  facebook: httpsUrl,
  mapUrl: httpsUrl,
  showLoyalty: z.boolean().default(true),
  showBooking: z.boolean().default(true),
});
export type WebsiteContent = z.output<typeof websiteContentSchema>;
export type WebsiteService = z.output<typeof websiteServiceSchema>;

/** Contenido guardado → contenido válido. Si lo guardado no cumple el esquema (versión vieja, edición a mano), se usa el vacío. */
export function readWebsiteContent(stored: unknown): WebsiteContent {
  const r = websiteContentSchema.safeParse(stored ?? {});
  return r.success ? r.data : websiteContentSchema.parse({});
}

/**
 * Una línea por servicio: "Nombre | Precio | Descripción" (precio y descripción opcionales). Una línea que empieza con
 * "#" abre un grupo ("# Entradas"); los servicios siguientes quedan en ese grupo. "#" solo cierra el grupo.
 */
export function parseServicesText(text: string | undefined): unknown[] {
  let category: string | undefined;
  const out: unknown[] = [];
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      category = line.replace(/^#+/, "").trim() || undefined;
      continue;
    }
    const [name, price, ...rest] = line.split("|").map((p) => p.trim());
    out.push({ name, price: price || undefined, description: rest.join(" | ") || undefined, category });
  }
  return out;
}

export function servicesToText(services: WebsiteService[]): string {
  const lines: string[] = [];
  let current: string | undefined;
  for (const s of services) {
    if (s.category !== current) {
      if (lines.length) lines.push("");
      lines.push(s.category ? `# ${s.category}` : "#");
      current = s.category;
    }
    lines.push([s.name, s.price ?? "", s.description ?? ""].join(" | ").replace(/(\s\|\s)+$/, ""));
  }
  return lines.join("\n");
}

/** Servicios en grupos consecutivos, en el orden escrito. Los que no tienen grupo forman un grupo sin título. */
export function groupServices(services: WebsiteService[]): { category: string | undefined; items: WebsiteService[] }[] {
  const groups: { category: string | undefined; items: WebsiteService[] }[] = [];
  for (const s of services) {
    const last = groups.at(-1);
    if (last && last.category === s.category) last.items.push(s);
    else groups.push({ category: s.category, items: [s] });
  }
  return groups;
}

const checkbox = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

/** Formulario del super admin → contenido. Los servicios llegan en un solo campo de texto, una línea por servicio. */
export const websiteContentFormSchema = z
  .object({
    heroTitle: z.string().optional(),
    heroSubtitle: z.string().optional(),
    about: z.string().optional(),
    servicesText: z.string().max(10_000, "Demasiado texto.").optional(),
    hours: z.string().optional(),
    whatsapp: z.string().optional(),
    instagram: z.string().optional(),
    facebook: z.string().optional(),
    mapUrl: z.string().optional(),
    showLoyalty: checkbox,
    showBooking: checkbox,
  })
  // Las líneas se validan con websiteContentSchema; sus errores se muestran en el campo de servicios, con su línea.
  .transform(({ servicesText, ...rest }, ctx): WebsiteContent => {
    const r = websiteContentSchema.safeParse({ ...rest, services: parseServicesText(servicesText) });
    if (r.success) return r.data;
    for (const issue of r.error.issues) {
      const [first, line] = issue.path;
      if (first === "services") {
        const where = typeof line === "number" ? `Servicio ${line + 1}: ` : "";
        ctx.addIssue({ code: "custom", path: ["servicesText"], message: `${where}${issue.message}` });
      } else {
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
      }
    }
    return z.NEVER;
  });

export const websiteSettingsSchema = z.object({
  enabled: checkbox,
  domain: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v || !v.trim()) return null;
      const d = normalizeDomain(v);
      if (!d) {
        ctx.addIssue({ code: "custom", message: "Dominio inválido. Ejemplo: esteticapatitos.com" });
        return z.NEVER;
      }
      return d;
    }),
  template: z.enum(TEMPLATE_IDS, { error: "Plantilla inválida." }).default("clasica"),
});

/** Plantilla guardada → plantilla conocida (una que se retiró del código cae en la clásica). */
export function templateOrDefault(id: string | null | undefined): TemplateId {
  return (TEMPLATE_IDS as readonly string[]).includes(id ?? "") ? (id as TemplateId) : "clasica";
}

/** Enlace de WhatsApp para el número guardado (solo dígitos). */
export function whatsappUrl(digits: string): string {
  return `https://wa.me/${digits}`;
}
