/**
 * Sitio web (landing) del negocio.
 *
 * - Solo el super admin lo activa, le pone dominio y edita el contenido.
 * - El panel del negocio solo ve si está activo, su dominio y la vista previa.
 * - La página pública sale del dominio (o del slug, en la vista previa). Un sitio apagado, de un negocio que no está
 *   ACTIVO o de un dominio desconocido responde igual: no existe.
 */
import { assertPermission, assertSuperAdmin, can, type StaffActor } from "@/server/auth/rbac";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { env } from "@/server/env";
import { audit } from "@/server/lib/audit";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { getPublicBooking } from "@/server/modules/barbershop/public-booking";
import { PUBLIC_BUSINESS_SELECT } from "@/server/modules/businesses/service";
import { listPublicPrograms } from "@/server/modules/programs/service";
import {
  isPlatformHost,
  parseSiteKey,
  readWebsiteContent,
  siteIconImageKey,
  templateOrDefault,
  websiteContentFormSchema,
  websiteSettingsSchema,
} from "./domain";

const WEBSITE_NOT_FOUND = () => errors.notFound("El sitio web");
const DOMAIN_TAKEN = () =>
  new AppError("CONFLICT", "Ese dominio ya lo usa otro negocio.", { domain: ["Ese dominio ya lo usa otro negocio."] });
const DOMAIN_IS_PLATFORM = () =>
  new AppError("VALIDATION", "Ese dominio es el de la plataforma.", { domain: ["Ese dominio es el de la plataforma."] });

/** Vista previa en el dominio de la plataforma (sirve antes de tener dominio propio). */
export function websitePreviewUrl(slug: string): string {
  return `${env().APP_URL}/sitio/${slug}`;
}

export function websiteDomainUrl(domain: string): string {
  return `https://${domain}`;
}

const SETTINGS_SELECT = { websiteEnabled: true, websiteDomain: true, websiteTemplate: true, websiteContent: true } as const;

// ───────────────────────── Super admin ─────────────────────────

/** Estado y contenido del sitio para la ficha del negocio en el admin. */
export async function getWebsiteForAdmin(actor: StaffActor, businessId: string) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  return withPlatform(async (tx) => {
    const b = await tx.business.findUnique({ where: { id }, select: { slug: true, settings: { select: SETTINGS_SELECT } } });
    if (!b) throw errors.notFound("El negocio");
    return {
      enabled: b.settings?.websiteEnabled ?? false,
      domain: b.settings?.websiteDomain ?? null,
      template: templateOrDefault(b.settings?.websiteTemplate),
      content: readWebsiteContent(b.settings?.websiteContent),
      previewUrl: websitePreviewUrl(b.slug),
    };
  });
}

/** Activar o apagar el sitio, su dominio y su plantilla. */
export async function setWebsiteSettings(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const s = parseInput(websiteSettingsSchema, input);
  const e = env();
  if (s.domain && isPlatformHost(s.domain, e.APP_URL, e.PLATFORM_HOSTS)) throw DOMAIN_IS_PLATFORM();
  const data = { websiteEnabled: s.enabled, websiteDomain: s.domain, websiteTemplate: s.template };
  try {
    await withPlatform(async (tx) => {
      const exists = await tx.business.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw errors.notFound("El negocio");
      await tx.businessSettings.upsert({ where: { businessId: id }, create: { businessId: id, ...data }, update: data });
      await audit(tx, actor, {
        businessId: id,
        action: "business.website_updated",
        entityType: "business",
        entityId: id,
        metadata: { enabled: s.enabled, domain: s.domain, template: s.template },
        ip: ctx.ip,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, "website_domain")) throw DOMAIN_TAKEN();
    throw err;
  }
}

/** Textos, servicios y contacto del sitio. Se puede preparar antes de activarlo. */
export async function updateWebsiteContent(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertSuperAdmin(actor);
  const id = parseInput(uuidSchema, businessId);
  const content = parseInput(websiteContentFormSchema, input);
  await withPlatform(async (tx) => {
    const exists = await tx.business.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw errors.notFound("El negocio");
    await tx.businessSettings.upsert({
      where: { businessId: id },
      create: { businessId: id, websiteContent: content },
      update: { websiteContent: content },
    });
    await audit(tx, actor, {
      businessId: id,
      action: "business.website_content_updated",
      entityType: "business",
      entityId: id,
      metadata: { services: content.services.length },
      ip: ctx.ip,
    });
  });
}

// ───────────────────────── Panel del negocio ─────────────────────────

/** Para el menú del panel: no lanza si el sitio está apagado o el actor no puede verlo. */
export async function isWebsiteEnabledFor(actor: StaffActor, businessId: string): Promise<boolean> {
  if (!can(actor, "business:update", businessId)) return false;
  const s = await withTenant(businessId, (tx) => tx.businessSettings.findUnique({ where: { businessId }, select: { websiteEnabled: true } }));
  return s?.websiteEnabled ?? false;
}

/** Lo que ve el negocio: si está activo, su dominio y la vista previa. Apagado = NOT_FOUND. */
export async function getWebsiteForPanel(actor: StaffActor, businessId: string) {
  assertPermission(actor, "business:update", businessId);
  return withTenant(businessId, async (tx) => {
    const b = await tx.business.findUnique({
      where: { id: businessId },
      select: { slug: true, settings: { select: { websiteEnabled: true, websiteDomain: true } } },
    });
    if (!b?.settings?.websiteEnabled) throw WEBSITE_NOT_FOUND();
    const domain = b.settings.websiteDomain;
    return { domain, domainUrl: domain ? websiteDomainUrl(domain) : null, previewUrl: websitePreviewUrl(b.slug) };
  });
}

// ───────────────────────── Página pública ─────────────────────────

/**
 * Datos de la landing para /sitio/[site] (dominio propio o slug), o null si no hay sitio. Solo datos públicos del
 * negocio: sus programas activos y, si tiene citas y el enlace para agendar activos, lo necesario para agendar.
 */
/**
 * Lo mínimo para el ícono del sitio (favicon) de un sitio activo, por dominio o slug: la imagen (el ícono cuadrado del
 * negocio si lo tiene, si no su logo), su nombre y su color. Las mismas reglas que la página: apagado, suspendido o
 * desconocido → null.
 */
export async function getSiteIconSource(siteKey: string) {
  const key = parseSiteKey(siteKey);
  if (!key) return null;
  const found = await withPlatform((tx) =>
    tx.businessSettings.findFirst({
      where: "domain" in key ? { websiteDomain: key.domain } : { business: { slug: key.slug } },
      select: { websiteEnabled: true, business: { select: { name: true, status: true, primaryColor: true, logoKey: true, iconKey: true } } },
    }),
  );
  if (!found || !found.websiteEnabled || found.business.status !== "ACTIVE") return null;
  const { name, primaryColor, logoKey, iconKey } = found.business;
  return { name, primaryColor, imageKey: siteIconImageKey({ logoKey, iconKey }) };
}

export async function getPublicSite(siteKey: string, now: Date = new Date()) {
  const key = parseSiteKey(siteKey);
  if (!key) return null;
  const found = await withPlatform((tx) =>
    tx.businessSettings.findFirst({
      where: "domain" in key ? { websiteDomain: key.domain } : { business: { slug: key.slug } },
      select: { ...SETTINGS_SELECT, bookingToken: true, business: { select: PUBLIC_BUSINESS_SELECT } },
    }),
  );
  if (!found || !found.websiteEnabled || found.business.status !== "ACTIVE") return null;

  const content = readWebsiteContent(found.websiteContent);
  const b = found.business;
  const programs = content.showLoyalty ? await listPublicPrograms(b.id) : [];
  // getPublicBooking aplica las mismas reglas que el enlace: módulo de citas activo, suscripción vigente, negocio activo.
  const booking = content.showBooking && found.bookingToken ? await getPublicBooking(found.bookingToken, now) : null;
  const appUrl = env().APP_URL;

  return {
    template: templateOrDefault(found.websiteTemplate),
    /** La vista previa por slug no se indexa: el contenido canónico vive en el dominio propio. */
    isPreview: "slug" in key,
    domain: found.websiteDomain,
    business: {
      name: b.name,
      slug: b.slug,
      description: b.description,
      category: b.category,
      address: b.address,
      phone: b.phone,
      logoKey: b.logoKey,
      iconKey: b.iconKey,
      primaryColor: b.primaryColor,
      secondaryColor: b.secondaryColor,
    },
    content,
    programs: programs.map((p) => ({ ...p, joinUrl: `${appUrl}/n/${b.slug}/p/${p.id}` })),
    myCardsUrl: `${appUrl}/mis-tarjetas`,
    booking: booking
      ? {
          token: found.bookingToken!,
          services: booking.services,
          professionals: booking.professionals,
          currency: booking.currency,
          timezone: booking.timezone,
          today: booking.today,
          maxDate: booking.maxDate,
        }
      : null,
  };
}
export type PublicSite = NonNullable<Awaited<ReturnType<typeof getPublicSite>>>;
