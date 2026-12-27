-- Cédula del cliente: identificador primario de cara al negocio, único por negocio. Migración aditiva.

-- AddColumn
ALTER TABLE "customer_business_profiles" ADD COLUMN "cedula" TEXT;

-- CreateIndex (búsquedas por cédula dentro del negocio)
CREATE INDEX "customer_business_profiles_business_id_cedula_idx" ON "customer_business_profiles"("business_id", "cedula");

-- CreateIndex: única por negocio mientras tenga cédula. Los perfiles sin cédula (antiguos o anonimizados)
-- no colisionan entre sí, y anonimizar (cedula = NULL) libera el valor para reutilizarlo.
CREATE UNIQUE INDEX "customer_business_profiles_cedula_unique" ON "customer_business_profiles"("business_id", "cedula") WHERE "cedula" IS NOT NULL;
