-- Enlace para agendar: cada negocio tiene como mucho un código secreto. Migración aditiva; no activa ningún enlace.
-- RLS: business_settings y appointments ya tienen RLS FORZADA.

-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN "booking_token" TEXT;
ALTER TABLE "appointments" ADD COLUMN "booked_online" BOOLEAN NOT NULL DEFAULT false;

-- Un código identifica a un solo negocio.
CREATE UNIQUE INDEX "business_settings_booking_token_key" ON "business_settings"("booking_token");

-- Escrito a mano: 24 bytes aleatorios en base64url. Impide guardar códigos cortos o adivinables.
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_booking_token_chk"
  CHECK ("booking_token" IS NULL OR "booking_token" ~ '^[A-Za-z0-9_-]{32}$');
