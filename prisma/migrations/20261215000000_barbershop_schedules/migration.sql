-- CreateTable
CREATE TABLE "professional_schedules" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "professional_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "professional_time_off" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "professional_time_off_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "professional_schedules_professional_id_weekday_idx" ON "professional_schedules"("professional_id", "weekday");

-- CreateIndex
CREATE INDEX "professional_schedules_business_id_idx" ON "professional_schedules"("business_id");

-- CreateIndex
CREATE INDEX "professional_time_off_professional_id_starts_at_idx" ON "professional_time_off"("professional_id", "starts_at");

-- CreateIndex
CREATE INDEX "professional_time_off_business_id_idx" ON "professional_time_off"("business_id");

-- AddForeignKey
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_professional_id_business_id_fkey" FOREIGN KEY ("professional_id", "business_id") REFERENCES "professionals"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_time_off" ADD CONSTRAINT "professional_time_off_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_time_off" ADD CONSTRAINT "professional_time_off_professional_id_business_id_fkey" FOREIGN KEY ("professional_id", "business_id") REFERENCES "professionals"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────── Escrito a mano: integridad y aislamiento (mismo patrón que 20261209000100_security) ─────────────
-- Migración aditiva: dos tablas nuevas. No modifica ni borra datos existentes.
-- El no-solapamiento de turnos del mismo día lo garantiza el servicio (bloquea la fila del barbero
-- y reemplaza el horario completo en una transacción). La EXCLUDE con btree_gist llega con las citas (INC-03).

ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_range_chk" CHECK (
  "weekday" BETWEEN 0 AND 6 AND
  "start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute" AND
  "start_minute" % 5 = 0 AND "end_minute" % 5 = 0
);

ALTER TABLE "professional_time_off" ADD CONSTRAINT "professional_time_off_range_chk" CHECK ("ends_at" > "starts_at");
ALTER TABLE "professional_time_off" ADD CONSTRAINT "professional_time_off_reason_chk" CHECK ("reason" IS NULL OR length("reason") <= 200);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professional_schedules', 'professional_time_off'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY "tenant_isolation" ON %I USING (app_rls_bypass() OR "business_id" = app_current_business_id()) WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id())',
      t
    );
  END LOOP;
END $$;
