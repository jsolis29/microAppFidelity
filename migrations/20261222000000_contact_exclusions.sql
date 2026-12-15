-- CreateEnum
CREATE TYPE "ContactExclusionReason" AS ENUM ('CUSTOMER_REQUEST', 'REPLIED_STOP', 'COMPLAINT', 'WRONG_NUMBER', 'OTHER');

-- CreateTable
CREATE TABLE "contact_exclusions" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "reason" "ContactExclusionReason" NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by_id" UUID,

    CONSTRAINT "contact_exclusions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contact_exclusions_business_id_phone_e164_idx" ON "contact_exclusions"("business_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "contact_exclusions_id_business_id_key" ON "contact_exclusions"("id", "business_id");

-- AddForeignKey
ALTER TABLE "contact_exclusions" ADD CONSTRAINT "contact_exclusions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;




-- ───────────── Escrito a mano: integridad y aislamiento (INC-09, PRO-RN-23) ─────────────
-- Migración aditiva: una tabla nueva y un enum. No modifica ni borra datos existentes.

-- Número en E.164 (misma forma que isE164 en src/server/modules/messaging/phone.ts).
ALTER TABLE "contact_exclusions" ADD CONSTRAINT "contact_exclusions_phone_chk" CHECK ("phone_e164" ~ '^\+[1-9][0-9]{7,14}$');

-- Quitar de la lista deja constancia de quién y cuándo (las dos columnas juntas).
ALTER TABLE "contact_exclusions" ADD CONSTRAINT "contact_exclusions_removed_chk" CHECK (
  ("removed_at" IS NULL AND "removed_by_id" IS NULL) OR ("removed_at" IS NOT NULL AND "removed_at" >= "created_at")
);

-- Un número tiene a lo sumo una exclusión vigente por negocio; las quitadas quedan como historial.
CREATE UNIQUE INDEX "contact_exclusions_active_phone_key" ON "contact_exclusions"("business_id", "phone_e164") WHERE "removed_at" IS NULL;

-- Historial: no se borra ni se reescribe. La única actualización admitida es quitar una exclusión vigente
-- (poner removed_at y removed_by_id sin tocar nada más). DELETE solo en la cascada al purgar el negocio.
CREATE OR REPLACE FUNCTION contact_exclusions_history_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "businesses" WHERE "id" = OLD."business_id") THEN
      RETURN OLD;
    END IF;
  ELSIF OLD."removed_at" IS NULL AND NEW."removed_at" IS NOT NULL
    AND NEW."id" = OLD."id" AND NEW."business_id" = OLD."business_id" AND NEW."phone_e164" = OLD."phone_e164"
    AND NEW."reason" = OLD."reason" AND NEW."created_by_id" IS NOT DISTINCT FROM OLD."created_by_id"
    AND NEW."created_at" = OLD."created_at" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'contact_exclusions solo admite quitar una exclusión vigente (% rechazado)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "contact_exclusions_history_guard"
  BEFORE UPDATE OR DELETE ON "contact_exclusions"
  FOR EACH ROW EXECUTE FUNCTION contact_exclusions_history_guard();

ALTER TABLE "contact_exclusions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contact_exclusions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "contact_exclusions"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
