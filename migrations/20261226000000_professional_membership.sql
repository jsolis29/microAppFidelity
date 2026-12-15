-- INC-14 (CIT-16): vínculo opcional barbero ↔ membresía del MISMO negocio, para "Mis citas".
-- Migración aditiva: una columna anulable, un índice único compuesto en business_memberships, un índice
-- único parcial, una FK compuesta y un trigger. No modifica ni borra datos existentes (todos quedan sin vínculo).
-- RLS: professionals y business_memberships ya tienen RLS FORZADA (20261214000000 y 20261209000100).

-- AlterTable
ALTER TABLE "professionals" ADD COLUMN "membership_id" UUID;

-- Destino de la FK compuesta (id, business_id): garantiza en la BD que el vínculo no apunta a otro negocio.
CREATE UNIQUE INDEX "business_memberships_id_business_id_key" ON "business_memberships"("id", "business_id");

-- ───────────── Escrito a mano ─────────────

-- Como mucho un barbero por membresía (= por usuario y negocio, porque la membresía es única por ambos).
CREATE UNIQUE INDEX "professionals_membership_unique"
  ON "professionals" ("business_id", "membership_id") WHERE "membership_id" IS NOT NULL;

-- FK compuesta. Si se borra la membresía (p. ej. al borrar el usuario), solo se anula membership_id:
-- ON DELETE SET NULL (columna) es sintaxis PG15+; business_id es NOT NULL y no se toca.
ALTER TABLE "professionals" ADD CONSTRAINT "professionals_membership_id_business_id_fkey"
  FOREIGN KEY ("membership_id", "business_id") REFERENCES "business_memberships"("id", "business_id")
  ON DELETE SET NULL ("membership_id") ON UPDATE CASCADE;

-- Revocar la membresía (status deja de ser ACTIVE) rompe el vínculo, por cualquier camino (servicio de equipo,
-- plataforma o SQL a mano). Reactivar la membresía NO lo restaura: se vuelve a vincular desde Barbería.
-- Corre con los permisos de quien actualiza: la RLS de professionals aplica (mismo negocio por la FK compuesta).
CREATE OR REPLACE FUNCTION business_memberships_unlink_professional() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'ACTIVE' AND OLD."status" = 'ACTIVE' THEN
    UPDATE "professionals" SET "membership_id" = NULL, "updated_at" = now()
     WHERE "membership_id" = NEW."id" AND "business_id" = NEW."business_id";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "business_memberships_unlink_professional"
  AFTER UPDATE OF "status" ON "business_memberships"
  FOR EACH ROW EXECUTE FUNCTION business_memberships_unlink_professional();
