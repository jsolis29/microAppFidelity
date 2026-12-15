-- CreateEnum
CREATE TYPE "AppointmentStampMode" AS ENUM ('OFF', 'OFFER', 'AUTO');

-- CreateEnum
CREATE TYPE "AppointmentStampStatus" AS ENUM ('NONE', 'GRANTED', 'DENIED', 'NOT_APPLICABLE');

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "stamp_attempted_at" TIMESTAMPTZ(3),
ADD COLUMN     "stamp_denial_reason" TEXT,
ADD COLUMN     "stamp_status" "AppointmentStampStatus" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "stamp_transaction_id" UUID;

-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN     "appointment_auto_issue_card" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "appointment_program_id" UUID,
ADD COLUMN     "appointment_stamp_mode" "AppointmentStampMode" NOT NULL DEFAULT 'OFFER';

-- AddForeignKey
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_appointment_program_id_business_id_fkey" FOREIGN KEY ("appointment_program_id", "business_id") REFERENCES "loyalty_programs"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;



-- ───────────── Escrito a mano (INC-05: sello al completar la cita y visitas por día) ─────────────

-- Resultado del sello coherente: solo una cita atendida tiene sello; GRANTED guarda la transacción;
-- el motivo solo existe si no se dio.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_stamp_chk" CHECK (
  ("stamp_status" = 'NONE' OR "status" = 'COMPLETED')
  AND (("stamp_status" = 'GRANTED') = ("stamp_transaction_id" IS NOT NULL))
  AND ("stamp_denial_reason" IS NULL OR ("stamp_status" IN ('DENIED', 'NOT_APPLICABLE') AND char_length("stamp_denial_reason") BETWEEN 1 AND 40))
  AND ("stamp_status" = 'NONE' OR "stamp_attempted_at" IS NOT NULL)
);

-- Visitas como eventos: la cita cuenta en el día de su inicio (starts_at), no en el de completed_at,
-- para que una cita completada 30 min antes o una llegada tarde caigan en el día correcto (revisión PO INC-04).
CREATE OR REPLACE VIEW "customer_visits" WITH (security_invoker = true) AS
  SELECT a."business_id", a."profile_id", a."starts_at" AS "visited_at", 'APPOINTMENT'::text AS "source",
         a."id" AS "appointment_id", a."professional_id"
    FROM "appointments" a
   WHERE a."status" = 'COMPLETED' AND a."profile_id" IS NOT NULL AND a."attendance_voided_at" IS NULL
  UNION ALL
  SELECT st."business_id", c."profile_id", st."created_at" AS "visited_at", 'STAMP'::text AS "source",
         NULL::uuid AS "appointment_id", NULL::uuid AS "professional_id"
    FROM "stamp_transactions" st
    JOIN "loyalty_cards" c ON c."id" = st."card_id" AND c."business_id" = st."business_id"
   WHERE st."type" = 'STAMP' AND (st."idempotency_key" IS NULL OR st."idempotency_key" NOT LIKE 'appt\_%');

-- Una visita = un día local del negocio con actividad del cliente (cita y sello por QR el mismo día = 1 visita).
-- Los conteos (ficha del cliente, KPIs, segmentos) leen días, no eventos. security_invoker: RLS del que consulta.
CREATE VIEW "customer_visit_days" WITH (security_invoker = true) AS
  SELECT v."business_id", v."profile_id",
         (v."visited_at" AT TIME ZONE b."timezone")::date AS "visit_date",
         bool_or(v."source" = 'APPOINTMENT') AS "has_appointment",
         max(v."visited_at") AS "last_visited_at"
    FROM "customer_visits" v
    JOIN "businesses" b ON b."id" = v."business_id"
   GROUP BY v."business_id", v."profile_id", (v."visited_at" AT TIME ZONE b."timezone")::date;
