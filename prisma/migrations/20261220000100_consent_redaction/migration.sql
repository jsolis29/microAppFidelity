-- AlterTable
ALTER TABLE "consent_records" ADD COLUMN     "redacted_at" TIMESTAMPTZ(3);



-- ───────────── Escrito a mano (revisión PO INC-07, B-1: supresión de datos personales del libro) ─────────────
-- Al anonimizar un perfil, sus filas de consent_records conservan la constancia (canal, acción, origen, versión,
-- actor, fechas) pero pierden los datos personales: phone_e164 (número consentido), ip y note (texto libre).
--
-- El trigger reconoce la redacción por su FORMA, no por una variable de sesión: cualquier código con el rol de la
-- app puede hacer set_config(), así que una variable no sería una frontera real. En cambio se exige que:
--   1) el perfil ya esté anonimizado (anonymized_at IS NOT NULL),
--   2) la fila no esté redactada todavía y quede marcada (redacted_at),
--   3) phone_e164, ip y note queden en NULL, y
--   4) TODAS las demás columnas queden idénticas.
-- Cualquier otro UPDATE sigue rechazado; DELETE solo en la cascada al purgar el negocio.

-- Un alta WhatsApp exige el número, salvo que la fila esté redactada.
ALTER TABLE "consent_records" DROP CONSTRAINT "consent_records_grant_chk";
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_grant_chk" CHECK (
  "action" <> 'GRANTED' OR ("text_version" IS NOT NULL AND ("channel" <> 'WHATSAPP' OR "phone_e164" IS NOT NULL OR "redacted_at" IS NOT NULL))
);
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_redacted_chk" CHECK (
  "redacted_at" IS NULL OR ("phone_e164" IS NULL AND "ip" IS NULL AND "note" IS NULL)
);

CREATE OR REPLACE FUNCTION consent_records_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Una fila nace sin redactar (si no, el CHECK de alta se podría saltear insertándola "redactada").
    IF NEW."redacted_at" IS NOT NULL THEN
      RAISE EXCEPTION 'consent_records: no se inserta una fila redactada' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "businesses" WHERE "id" = OLD."business_id") THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD."redacted_at" IS NULL AND NEW."redacted_at" IS NOT NULL
     AND NEW."phone_e164" IS NULL AND NEW."ip" IS NULL AND NEW."note" IS NULL
     AND NEW."id" = OLD."id" AND NEW."seq" = OLD."seq"
     AND NEW."business_id" = OLD."business_id" AND NEW."profile_id" = OLD."profile_id"
     AND NEW."channel" = OLD."channel" AND NEW."action" = OLD."action" AND NEW."source" = OLD."source"
     AND NEW."text_version" IS NOT DISTINCT FROM OLD."text_version"
     AND NEW."actor_type" = OLD."actor_type" AND NEW."actor_id" IS NOT DISTINCT FROM OLD."actor_id"
     AND NEW."created_at" = OLD."created_at"
     AND EXISTS (
       SELECT 1 FROM "customer_business_profiles" p
        WHERE p."id" = OLD."profile_id" AND p."business_id" = OLD."business_id" AND p."anonymized_at" IS NOT NULL
     ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'consent_records es de solo inserción (% rechazado)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

DROP TRIGGER "consent_records_append_only" ON "consent_records";
CREATE TRIGGER "consent_records_append_only"
  BEFORE INSERT OR UPDATE OR DELETE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION consent_records_append_only();

-- Backfill (idempotente): perfiles ya anonimizados antes de esta migración.
SELECT set_config('app.bypass_rls', 'on', false);
UPDATE "consent_records" r
   SET "phone_e164" = NULL, "ip" = NULL, "note" = NULL, "redacted_at" = now()
 WHERE r."redacted_at" IS NULL
   AND EXISTS (SELECT 1 FROM "customer_business_profiles" p WHERE p."id" = r."profile_id" AND p."anonymized_at" IS NOT NULL);
SELECT set_config('app.bypass_rls', '', false);
