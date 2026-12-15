-- CreateEnum
CREATE TYPE "CampaignSegment" AS ENUM ('ALL', 'FREQUENT', 'NEW', 'INACTIVE', 'MIN_VISITS', 'NEAR_REWARD', 'REWARD_AVAILABLE');

-- CreateEnum
CREATE TYPE "CampaignChannel" AS ENUM ('WHATSAPP_MANUAL', 'WHATSAPP_API');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PREPARED', 'CLOSED');

-- CreateTable
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "segment" "CampaignSegment" NOT NULL,
    "segment_params" JSONB NOT NULL DEFAULT '{}',
    "message_template" TEXT NOT NULL,
    "channel" "CampaignChannel" NOT NULL DEFAULT 'WHATSAPP_MANUAL',
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID,
    "prepared_at" TIMESTAMPTZ(3),
    "prepared_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaigns_business_id_promotion_id_created_at_idx" ON "campaigns"("business_id", "promotion_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_id_business_id_key" ON "campaigns"("id", "business_id");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_promotion_id_business_id_fkey" FOREIGN KEY ("promotion_id", "business_id") REFERENCES "promotions"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;




-- ───────────── Escrito a mano: integridad y aislamiento (INC-10, PRO-RN-03, PRO-RN-08 a 13) ─────────────
-- Migración aditiva: una tabla nueva y tres enums. No modifica ni borra datos existentes.

-- PRO-RN-10: el mensaje no está vacío y su plantilla no pasa de 600 caracteres (el límite del texto renderizado, con el
-- pie de baja y el nombre más largo posible, lo valida el servicio con composer-domain.ts).
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_template_chk" CHECK (length(btrim("message_template")) BETWEEN 1 AND 600);

-- Parámetros del segmento: siempre un objeto JSON (los valores los valida segmentInputSchema).
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_segment_params_chk" CHECK (jsonb_typeof("segment_params") = 'object');

-- Un borrador todavía no se preparó; una campaña preparada sabe cuándo y por quién (INC-11).
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_prepared_chk" CHECK (
  CASE "status"
    WHEN 'DRAFT'    THEN "prepared_at" IS NULL AND "prepared_by_id" IS NULL
    WHEN 'PREPARED' THEN "prepared_at" IS NOT NULL
    ELSE true
  END
);

ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "campaigns" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "campaigns"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
