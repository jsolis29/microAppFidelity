-- CreateEnum
CREATE TYPE "AppointmentEventType" AS ENUM ('CREATED', 'UPDATED', 'RESCHEDULED', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'WALK_IN', 'ATTENDANCE_VOIDED');

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "attendance_void_reason" TEXT,
ADD COLUMN     "attendance_voided_at" TIMESTAMPTZ(3),
ADD COLUMN     "attendance_voided_by_id" UUID,
ADD COLUMN     "completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "completed_by_id" UUID,
ADD COLUMN     "is_walk_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "no_show_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "appointment_events" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "type" "AppointmentEventType" NOT NULL,
    "from_status" "AppointmentStatus",
    "to_status" "AppointmentStatus",
    "actor_id" UUID,
    "actor_name" TEXT,
    "data" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appointment_events_appointment_id_created_at_idx" ON "appointment_events"("appointment_id", "created_at");

-- CreateIndex
CREATE INDEX "appointment_events_business_id_created_at_idx" ON "appointment_events"("business_id", "created_at");

-- AddForeignKey
ALTER TABLE "appointment_events" ADD CONSTRAINT "appointment_events_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_events" ADD CONSTRAINT "appointment_events_appointment_id_business_id_fkey" FOREIGN KEY ("appointment_id", "business_id") REFERENCES "appointments"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────── Escrito a mano (INC-04: asistencias, historial y visitas) ─────────────

-- Asistencia coherente con el estado.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_completed_chk" CHECK (
  ("status" = 'COMPLETED') = ("completed_at" IS NOT NULL)
  AND ("completed_by_id" IS NULL OR "completed_at" IS NOT NULL)
);
-- "No asistió" deja su marca; se conserva si después llegó tarde y se completó (mismo día).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_show_chk" CHECK (
  ("status" <> 'NO_SHOW' OR "no_show_at" IS NOT NULL)
  AND ("no_show_at" IS NULL OR "status" IN ('NO_SHOW', 'COMPLETED'))
);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_walk_in_chk" CHECK (NOT "is_walk_in" OR "status" = 'COMPLETED');
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_void_chk" CHECK (
  ("attendance_voided_at" IS NULL OR "status" = 'COMPLETED')
  AND ("attendance_voided_by_id" IS NULL OR "attendance_voided_at" IS NOT NULL)
  AND ("attendance_void_reason" IS NULL OR ("attendance_voided_at" IS NOT NULL AND char_length("attendance_void_reason") BETWEEN 1 AND 200))
);

ALTER TABLE "appointment_events" ADD CONSTRAINT "appointment_events_actor_name_chk" CHECK (
  "actor_name" IS NULL OR char_length("actor_name") <= 120
);

-- Historial de solo inserción: se rechaza UPDATE y DELETE. La única excepción es el borrado en cascada
-- al purgar un negocio (la fila del negocio ya no existe cuando llega la cascada).
CREATE OR REPLACE FUNCTION appointment_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "businesses" WHERE "id" = OLD."business_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'appointment_events es de solo inserción (% rechazado)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "appointment_events_append_only"
  BEFORE UPDATE OR DELETE ON "appointment_events"
  FOR EACH ROW EXECUTE FUNCTION appointment_events_append_only();

ALTER TABLE "appointment_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "appointment_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "appointment_events"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());

-- Visitas derivadas (decisión aprobada: vista, no tabla). security_invoker = true: se aplican las
-- políticas RLS de las tablas de abajo con el rol que consulta (FORCE incluido).
--  - APPOINTMENT: citas COMPLETED con cliente registrado y sin asistencia anulada (incluye llegadas sin cita).
--    Las de invitados (sin perfil) no son visitas de un cliente: cuentan en los KPIs de citas, no aquí.
--  - STAMP: sellos registrados sin cita. Gancho para INC-05: el sello al completar una cita usará la clave
--    de idempotencia 'appt_<id>' y se excluye aquí para no contar dos veces la misma visita.
CREATE VIEW "customer_visits" WITH (security_invoker = true) AS
  SELECT a."business_id", a."profile_id", a."completed_at" AS "visited_at", 'APPOINTMENT'::text AS "source",
         a."id" AS "appointment_id", a."professional_id"
    FROM "appointments" a
   WHERE a."status" = 'COMPLETED' AND a."profile_id" IS NOT NULL AND a."attendance_voided_at" IS NULL
  UNION ALL
  SELECT st."business_id", c."profile_id", st."created_at" AS "visited_at", 'STAMP'::text AS "source",
         NULL::uuid AS "appointment_id", NULL::uuid AS "professional_id"
    FROM "stamp_transactions" st
    JOIN "loyalty_cards" c ON c."id" = st."card_id" AND c."business_id" = st."business_id"
   WHERE st."type" = 'STAMP' AND (st."idempotency_key" IS NULL OR st."idempotency_key" NOT LIKE 'appt\_%');
