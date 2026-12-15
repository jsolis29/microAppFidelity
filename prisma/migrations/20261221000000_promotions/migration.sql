-- CreateEnum
CREATE TYPE "PromotionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "PromotionBenefitType" AS ENUM ('PERCENT', 'FIXED_AMOUNT', 'CUSTOM');

-- CreateEnum
CREATE TYPE "PromotionTemplate" AS ENUM ('PERCENT', 'FIXED', 'FREQUENCY', 'INACTIVE', 'CUSTOM');

-- CreateTable
CREATE TABLE "promotions" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "benefit_type" "PromotionBenefitType" NOT NULL,
    "benefit_value" INTEGER,
    "benefit_text" TEXT,
    "terms" TEXT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "status" "PromotionStatus" NOT NULL DEFAULT 'DRAFT',
    "template" "PromotionTemplate" NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotions_business_id_status_idx" ON "promotions"("business_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "promotions_id_business_id_key" ON "promotions"("id", "business_id");

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ───────────── Escrito a mano: integridad y aislamiento (mismo patrón que 20261214000000_barbershop_catalog) ─────────────
-- Migración aditiva: una tabla nueva y tres enums. No modifica ni borra datos existentes.

ALTER TABLE "promotions" ADD CONSTRAINT "promotions_text_chk" CHECK (
  length(btrim("name")) BETWEEN 1 AND 80
  AND ("description" IS NULL OR length("description") <= 500)
  AND ("terms" IS NULL OR length("terms") <= 1000)
);

-- PRO-RN-04: PERCENT entero 1-100, FIXED_AMOUNT > 0 (centavos), CUSTOM con texto (máx. 120) y sin valor numérico.
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_benefit_chk" CHECK (COALESCE(
  CASE "benefit_type"
    WHEN 'PERCENT'      THEN "benefit_value" IS NOT NULL AND "benefit_value" BETWEEN 1 AND 100 AND "benefit_text" IS NULL
    WHEN 'FIXED_AMOUNT' THEN "benefit_value" IS NOT NULL AND "benefit_value" > 0 AND "benefit_text" IS NULL
    WHEN 'CUSTOM'       THEN "benefit_value" IS NULL AND "benefit_text" IS NOT NULL AND length(btrim("benefit_text")) BETWEEN 1 AND 120
  END, false)
);

-- PRO-RN-04: si hay fin, es posterior al inicio.
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_dates_chk" CHECK ("ends_at" IS NULL OR "starts_at" < "ends_at");

ALTER TABLE "promotions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "promotions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "promotions"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
