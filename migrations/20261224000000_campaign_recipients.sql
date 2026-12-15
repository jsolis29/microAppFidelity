-- CreateEnum
CREATE TYPE "CampaignRecipientStatus" AS ENUM ('PENDING', 'OPENED', 'MARKED_SENT', 'SKIPPED', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "CampaignRecipientExclusion" AS ENUM ('NO_CONSENT', 'INVALID_PHONE', 'EXCLUDED', 'FREQUENCY_LIMIT', 'ANONYMIZED');

-- CreateTable
CREATE TABLE "campaign_recipients" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "phone_e164" TEXT,
    "rendered_message" TEXT,
    "status" "CampaignRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "opened_at" TIMESTAMPTZ(3),
    "marked_sent_at" TIMESTAMPTZ(3),
    "marked_by_id" UUID,
    "skipped_at" TIMESTAMPTZ(3),
    "skipped_by_id" UUID,
    "excluded_at" TIMESTAMPTZ(3),
    "excluded_reason" "CampaignRecipientExclusion",
    "redacted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaign_recipients_business_id_status_marked_sent_at_idx" ON "campaign_recipients"("business_id", "status", "marked_sent_at");

-- CreateIndex
CREATE INDEX "campaign_recipients_business_id_phone_e164_idx" ON "campaign_recipients"("business_id", "phone_e164");

-- CreateIndex
CREATE INDEX "campaign_recipients_business_id_profile_id_idx" ON "campaign_recipients"("business_id", "profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_recipients_campaign_id_profile_id_key" ON "campaign_recipients"("campaign_id", "profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_recipients_campaign_id_phone_e164_key" ON "campaign_recipients"("campaign_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_recipients_id_business_id_key" ON "campaign_recipients"("id", "business_id");

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_business_id_fkey" FOREIGN KEY ("campaign_id", "business_id") REFERENCES "campaigns"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_profile_id_business_id_fkey" FOREIGN KEY ("profile_id", "business_id") REFERENCES "customer_business_profiles"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;





-- ───────────── Escrito a mano: integridad y aislamiento (INC-11, PRO-RN-06, PRO-RN-14 a 19, PRO-RN-25 a 27) ─────────────
-- Migración aditiva: una tabla nueva y dos enums. No modifica ni borra datos existentes.

-- El número es E.164 y el mensaje no está vacío ni pasa de 600 (PRO-RN-10); los dos faltan solo si la fila se redactó
-- al anonimizar al cliente (PRO-RN-27), y entonces faltan los dos.
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_snapshot_chk" CHECK (COALESCE(
  CASE WHEN "redacted_at" IS NULL
    THEN "phone_e164" ~ '^\+[1-9][0-9]{7,14}$' AND length("rendered_message") BETWEEN 1 AND 600
    ELSE "phone_e164" IS NULL AND "rendered_message" IS NULL
  END, false)
);

-- Coherencia de cada estado (PRO-RN-15 a 17). COALESCE(..., false): un NULL en la expresión no deja pasar la fila.
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_status_chk" CHECK (COALESCE(
  CASE "status"
    WHEN 'PENDING' THEN "opened_at" IS NULL AND "marked_sent_at" IS NULL AND "marked_by_id" IS NULL
                        AND "skipped_at" IS NULL AND "skipped_by_id" IS NULL AND "excluded_at" IS NULL AND "excluded_reason" IS NULL
    WHEN 'OPENED' THEN "opened_at" IS NOT NULL AND "marked_sent_at" IS NULL AND "marked_by_id" IS NULL
                        AND "skipped_at" IS NULL AND "skipped_by_id" IS NULL AND "excluded_at" IS NULL AND "excluded_reason" IS NULL
    -- PRO-RN-17: solo se marca como enviado lo que se abrió antes.
    WHEN 'MARKED_SENT' THEN "opened_at" IS NOT NULL AND "marked_sent_at" IS NOT NULL AND "marked_by_id" IS NOT NULL
                        AND "marked_sent_at" >= "opened_at"
                        AND "skipped_at" IS NULL AND "skipped_by_id" IS NULL AND "excluded_at" IS NULL AND "excluded_reason" IS NULL
    WHEN 'SKIPPED' THEN "skipped_at" IS NOT NULL AND "marked_sent_at" IS NULL AND "marked_by_id" IS NULL
                        AND "excluded_at" IS NULL AND "excluded_reason" IS NULL
    WHEN 'EXCLUDED' THEN "excluded_at" IS NOT NULL AND "excluded_reason" IS NOT NULL
                        AND "marked_sent_at" IS NULL AND "marked_by_id" IS NULL AND "skipped_at" IS NULL AND "skipped_by_id" IS NULL
  END, false)
);

-- Snapshot (PRO-RN-06): la fila nace PENDING y sin redactar; después no cambian el negocio, la campaña, el perfil, el
-- número ni el mensaje. Única excepción: la redacción al anonimizar, reconocida por su FORMA (como consent_records en
-- INC-07, no por una variable de sesión): el perfil ya está anonimizado, la fila no estaba redactada y queda marcada,
-- y el número y el mensaje quedan en NULL. DELETE solo en la cascada al purgar el negocio.
CREATE OR REPLACE FUNCTION campaign_recipients_snapshot_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PENDING' OR NEW."redacted_at" IS NOT NULL THEN
      RAISE EXCEPTION 'campaign_recipients: una fila nace PENDING y sin redactar' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "businesses" WHERE "id" = OLD."business_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'campaign_recipients: no se borran destinatarios' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."business_id" <> OLD."business_id" OR NEW."campaign_id" <> OLD."campaign_id"
     OR NEW."profile_id" <> OLD."profile_id" OR NEW."created_at" <> OLD."created_at"
     OR (OLD."redacted_at" IS NOT NULL AND NEW."redacted_at" IS DISTINCT FROM OLD."redacted_at") THEN
    RAISE EXCEPTION 'campaign_recipients: el destinatario no cambia de campaña ni de perfil' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."phone_e164" IS DISTINCT FROM OLD."phone_e164" OR NEW."rendered_message" IS DISTINCT FROM OLD."rendered_message"
     OR NEW."redacted_at" IS DISTINCT FROM OLD."redacted_at" THEN
    IF OLD."redacted_at" IS NULL AND NEW."redacted_at" IS NOT NULL
       AND NEW."phone_e164" IS NULL AND NEW."rendered_message" IS NULL
       AND EXISTS (
         SELECT 1 FROM "customer_business_profiles" p
          WHERE p."id" = OLD."profile_id" AND p."business_id" = OLD."business_id" AND p."anonymized_at" IS NOT NULL
       ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'campaign_recipients: el número y el mensaje preparados no cambian' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "campaign_recipients_snapshot_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "campaign_recipients"
  FOR EACH ROW EXECUTE FUNCTION campaign_recipients_snapshot_guard();

ALTER TABLE "campaign_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "campaign_recipients" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "campaign_recipients"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
