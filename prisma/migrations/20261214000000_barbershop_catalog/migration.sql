-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN     "appointments_enabled" BOOLEAN;

-- CreateTable
CREATE TABLE "professionals" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "professionals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_services" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "duration_minutes" INTEGER NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "catalog_services_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "professionals_business_id_active_idx" ON "professionals"("business_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "professionals_id_business_id_key" ON "professionals"("id", "business_id");

-- CreateIndex
CREATE INDEX "catalog_services_business_id_active_idx" ON "catalog_services"("business_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "catalog_services_id_business_id_key" ON "catalog_services"("id", "business_id");

-- AddForeignKey
ALTER TABLE "professionals" ADD CONSTRAINT "professionals_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_services" ADD CONSTRAINT "catalog_services_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────── Escrito a mano: integridad y aislamiento (mismo patrón que 20261209000100_security) ─────────────
-- Migración aditiva: dos tablas nuevas y una columna anulable. No modifica ni borra datos existentes.

ALTER TABLE "professionals" ADD CONSTRAINT "professionals_name_chk"
  CHECK (length(btrim("name")) BETWEEN 1 AND 80);

ALTER TABLE "catalog_services" ADD CONSTRAINT "catalog_services_name_chk"
  CHECK (length(btrim("name")) BETWEEN 1 AND 80);
ALTER TABLE "catalog_services" ADD CONSTRAINT "catalog_services_values_chk" CHECK (
  "duration_minutes" BETWEEN 5 AND 480 AND "duration_minutes" % 5 = 0 AND "price_cents" >= 0
);

-- Un nombre de servicio por negocio (sin distinguir mayúsculas).
CREATE UNIQUE INDEX "catalog_services_name_unique" ON "catalog_services" ("business_id", lower(btrim("name")));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professionals', 'catalog_services'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY "tenant_isolation" ON %I USING (app_rls_bypass() OR "business_id" = app_current_business_id()) WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id())',
      t
    );
  END LOOP;
END $$;
