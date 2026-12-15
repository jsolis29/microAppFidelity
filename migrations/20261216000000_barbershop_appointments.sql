-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "profile_id" UUID,
    "guest_name" TEXT,
    "guest_phone" TEXT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "service_name" TEXT NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appointments_business_id_starts_at_idx" ON "appointments"("business_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_professional_id_starts_at_idx" ON "appointments"("professional_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_service_id_starts_at_idx" ON "appointments"("service_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_profile_id_idx" ON "appointments"("profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_id_business_id_key" ON "appointments"("id", "business_id");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_professional_id_business_id_fkey" FOREIGN KEY ("professional_id", "business_id") REFERENCES "professionals"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_service_id_business_id_fkey" FOREIGN KEY ("service_id", "business_id") REFERENCES "catalog_services"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_profile_id_business_id_fkey" FOREIGN KEY ("profile_id", "business_id") REFERENCES "customer_business_profiles"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ───────────── Escrito a mano: integridad y aislamiento (mismo patrón que 20261209000100_security) ─────────────
-- Migración aditiva: tabla nueva, extensión y un índice único parcial. No modifica ni borra datos.

-- btree_gist es "trusted" (PG13+): la instala el dueño de la base sin superusuario (verificado con el rol de la app).
-- En producción el proveedor debe permitirla (ver docs/DEPLOYMENT.md).
create extension if not exists "btree_gist" with schema extensions cascade;

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_time_chk" CHECK (
  "ends_at" > "starts_at" AND
  -- timestamptz - timestamptz es IMMUTABLE (timestamptz + interval es solo STABLE).
  extract(epoch FROM ("ends_at" - "starts_at")) = "duration_minutes" * 60 AND
  "duration_minutes" BETWEEN 5 AND 480 AND "price_cents" >= 0
);

-- Exactamente una identidad: cliente registrado o invitado (nombre obligatorio, teléfono opcional).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_identity_chk" CHECK (
  ("profile_id" IS NOT NULL AND "guest_name" IS NULL AND "guest_phone" IS NULL) OR
  ("profile_id" IS NULL AND "guest_name" IS NOT NULL AND length(btrim("guest_name")) BETWEEN 1 AND 80)
);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_guest_phone_chk" CHECK (
  "guest_phone" IS NULL OR ("guest_phone" ~ '^[+0-9 ()-]+$' AND length("guest_phone") <= 30)
);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_text_chk" CHECK (
  ("notes" IS NULL OR length("notes") <= 500) AND
  ("cancel_reason" IS NULL OR length("cancel_reason") <= 200) AND
  length(btrim("service_name")) BETWEEN 1 AND 80
);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_cancelled_chk" CHECK (
  ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL) AND
  ("cancel_reason" IS NULL OR "status" = 'CANCELLED')
);

-- Sin doble reserva: un barbero no tiene dos citas activas que se crucen. Intervalos [inicio, fin): las contiguas no chocan.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap" EXCLUDE USING gist (
  "business_id" WITH =,
  "professional_id" WITH =,
  tstzrange("starts_at", "ends_at", '[)') WITH &&
) WHERE ("status" IN ('PENDING', 'CONFIRMED'));

-- Barberos activos con nombre único por negocio (sin distinguir mayúsculas), para distinguirlos en la agenda.
CREATE UNIQUE INDEX "professionals_active_name_unique"
  ON "professionals" ("business_id", lower(btrim("name"))) WHERE "active";

ALTER TABLE "appointments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "appointments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "appointments"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
