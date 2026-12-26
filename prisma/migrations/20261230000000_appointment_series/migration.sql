-- Citas recurrentes: la serie agrupa citas que se crean todas al guardar. Migración aditiva.

-- CreateTable
CREATE TABLE "appointment_series" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "every_weeks" INTEGER NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_series_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN "series_id" UUID;

-- CreateIndex
CREATE INDEX "appointment_series_business_id_idx" ON "appointment_series"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_series_id_business_id_key" ON "appointment_series"("id", "business_id");

-- CreateIndex
CREATE INDEX "appointments_series_id_starts_at_idx" ON "appointments"("series_id", "starts_at");

-- AddForeignKey
ALTER TABLE "appointment_series" ADD CONSTRAINT "appointment_series_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_series_id_business_id_fkey" FOREIGN KEY ("series_id", "business_id") REFERENCES "appointment_series"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "appointment_series" ADD CONSTRAINT "appointment_series_rule_chk" CHECK (
  "every_weeks" BETWEEN 1 AND 4 AND "ends_on" >= "starts_on" AND "ends_on" <= "starts_on" + 366
);

ALTER TABLE "appointment_series" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "appointment_series" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "appointment_series"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
