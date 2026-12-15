-- CreateEnum
CREATE TYPE "ConsentChannel" AS ENUM ('GENERAL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "ConsentAction" AS ENUM ('GRANTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ConsentSource" AS ENUM ('SIGNUP_FORM', 'CUSTOMER_PORTAL', 'STAFF', 'MIGRATION', 'ANONYMIZATION', 'PHONE_CHANGED');

-- AlterTable
ALTER TABLE "customer_business_profiles" ADD COLUMN     "phone_e164" TEXT;

-- CreateTable
CREATE TABLE "consent_records" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "business_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "channel" "ConsentChannel" NOT NULL,
    "action" "ConsentAction" NOT NULL,
    "source" "ConsentSource" NOT NULL,
    "phone_e164" TEXT,
    "text_version" TEXT,
    "note" TEXT,
    "actor_type" "ActorType" NOT NULL,
    "actor_id" UUID,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consent_records_profile_id_channel_created_at_idx" ON "consent_records"("profile_id", "channel", "created_at");

-- CreateIndex
CREATE INDEX "consent_records_business_id_created_at_idx" ON "consent_records"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "customer_business_profiles_business_id_phone_e164_idx" ON "customer_business_profiles"("business_id", "phone_e164");

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_profile_id_business_id_fkey" FOREIGN KEY ("profile_id", "business_id") REFERENCES "customer_business_profiles"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ───────────── Escrito a mano (INC-07: teléfono E.164 y consentimiento WhatsApp) ─────────────

ALTER TABLE "customer_business_profiles" ADD CONSTRAINT "customer_business_profiles_phone_e164_chk" CHECK (
  "phone_e164" IS NULL OR "phone_e164" ~ '^\+[1-9][0-9]{7,14}$'
);

ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_phone_e164_chk" CHECK (
  "phone_e164" IS NULL OR "phone_e164" ~ '^\+[1-9][0-9]{7,14}$'
);
-- Un alta guarda la versión del texto; un alta WhatsApp además el número consentido.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_grant_chk" CHECK (
  "action" <> 'GRANTED' OR ("text_version" IS NOT NULL AND ("channel" <> 'WHATSAPP' OR "phone_e164" IS NOT NULL))
);
-- Coherencia origen/acción: el personal solo registra bajas (decisión D5); anonimización y cambio de
-- teléfono solo retiran; la migración solo trae el opt-in GENERAL heredado.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_source_chk" CHECK (
  ("source" <> 'STAFF' OR "action" = 'WITHDRAWN')
  AND ("source" NOT IN ('ANONYMIZATION', 'PHONE_CHANGED') OR "action" = 'WITHDRAWN')
  AND ("source" <> 'MIGRATION' OR ("action" = 'GRANTED' AND "channel" = 'GENERAL'))
);
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_actor_chk" CHECK (
  ("actor_type" = 'SYSTEM') = ("actor_id" IS NULL)
);
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_lengths_chk" CHECK (
  ("note" IS NULL OR char_length("note") BETWEEN 1 AND 200)
  AND ("text_version" IS NULL OR char_length("text_version") BETWEEN 1 AND 40)
  AND ("ip" IS NULL OR char_length("ip") <= 64)
);

-- Libro mayor de solo inserción: se rechaza UPDATE y DELETE. La única excepción es el borrado en cascada
-- al purgar un negocio (la fila del negocio ya no existe cuando llega la cascada).
CREATE OR REPLACE FUNCTION consent_records_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "businesses" WHERE "id" = OLD."business_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'consent_records es de solo inserción (% rechazado)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "consent_records_append_only"
  BEFORE UPDATE OR DELETE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION consent_records_append_only();

ALTER TABLE "consent_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "consent_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "consent_records"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());

-- Backfills (idempotentes, no destructivos). Las tablas tienen RLS FORZADO: si el rol que migra no es
-- superusuario, se activa el bypass de la sesión (mismo mecanismo que withPlatform) y se restaura al final.
SELECT set_config('app.bypass_rls', 'on', false);

-- 1) phone_e164 desde phone (el original no se toca). Misma regla que normalizePhone() en
--    src/server/modules/messaging/phone.ts (una prueba compara ambas): se quitan espacios, guiones, puntos y
--    paréntesis; "00" inicial = "+"; CR: 8 dígitos que empiezan con 2/4 (fijo) o 5/6/7/8 (móvil), con o sin 506;
--    otro país: solo si ya viene en E.164. Lo que no se puede normalizar queda en NULL.
UPDATE "customer_business_profiles" p
   SET "phone_e164" = n."e164"
  FROM (
    SELECT x."id",
           CASE
             WHEN x."s" ~ '^\+506[245678][0-9]{7}$' THEN x."s"
             WHEN x."s" ~ '^\+506' THEN NULL
             WHEN x."s" ~ '^\+[1-9][0-9]{7,14}$' THEN x."s"
             WHEN x."country" = 'CR' AND x."s" ~ '^[245678][0-9]{7}$' THEN '+506' || x."s"
             WHEN x."country" = 'CR' AND x."s" ~ '^506[245678][0-9]{7}$' THEN '+' || x."s"
             ELSE NULL
           END AS "e164"
      FROM (
        SELECT c."id", b."country",
               CASE WHEN d."d" LIKE '00%' THEN '+' || substr(d."d", 3) ELSE d."d" END AS "s"
          FROM "customer_business_profiles" c
          JOIN "businesses" b ON b."id" = c."business_id"
          CROSS JOIN LATERAL (SELECT regexp_replace(c."phone", '[[:space:]().-]', '', 'g') AS "d") d
         WHERE c."phone" IS NOT NULL AND c."phone_e164" IS NULL AND c."anonymized_at" IS NULL
      ) x
  ) n
 WHERE p."id" = n."id" AND n."e164" IS NOT NULL;

-- 2) Opt-in genérico heredado ("novedades") → consentimiento GENERAL (decisión D4/D5: NO es consentimiento
--    WhatsApp; el cliente debe dar uno nuevo). Solo perfiles sin ningún registro GENERAL todavía.
INSERT INTO "consent_records" ("id", "business_id", "profile_id", "channel", "action", "source", "text_version", "actor_type", "created_at")
SELECT gen_random_uuid(), c."business_id", c."id", 'GENERAL', 'GRANTED', 'MIGRATION', 'legacy-novedades', 'SYSTEM', c."created_at"
  FROM "customer_business_profiles" c
 WHERE c."marketing_opt_in" = true AND c."anonymized_at" IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM "consent_records" r WHERE r."profile_id" = c."id" AND r."channel" = 'GENERAL'
   );

SELECT set_config('app.bypass_rls', '', false);
