-- Sitio web (landing) por negocio. Migración aditiva: ningún negocio queda con el sitio activado.
-- RLS: business_settings ya tiene RLS FORZADA.

-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN "website_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "business_settings" ADD COLUMN "website_domain" TEXT;
ALTER TABLE "business_settings" ADD COLUMN "website_template" TEXT NOT NULL DEFAULT 'clasica';
ALTER TABLE "business_settings" ADD COLUMN "website_content" JSONB;

-- Un dominio identifica a un solo negocio.
CREATE UNIQUE INDEX "business_settings_website_domain_key" ON "business_settings"("website_domain");

-- Escrito a mano: el dominio se guarda normalizado (minúsculas, sin protocolo, puerto, ruta ni "www.").
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_website_domain_chk"
  CHECK ("website_domain" IS NULL OR (
    "website_domain" ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
    AND length("website_domain") <= 253
    AND "website_domain" NOT LIKE 'www.%'
  ));

ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_website_template_chk"
  CHECK ("website_template" ~ '^[a-z0-9-]{1,40}$');
