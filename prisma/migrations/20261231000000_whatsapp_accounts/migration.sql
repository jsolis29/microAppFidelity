-- WhatsApp por negocio: configuración y cola de mensajes automáticos de citas. Migración aditiva.

-- CreateEnum
CREATE TYPE "WhatsappMode" AS ENUM ('OFF', 'SIMULATED', 'META');

-- CreateEnum
CREATE TYPE "WhatsappMessageKind" AS ENUM ('CONFIRMATION', 'REMINDER', 'TEST');

-- CreateEnum
CREATE TYPE "WhatsappMessageStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "whatsapp_accounts" (
    "business_id" UUID NOT NULL,
    "mode" "WhatsappMode" NOT NULL DEFAULT 'OFF',
    "confirmation_enabled" BOOLEAN NOT NULL DEFAULT true,
    "reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
    "reminder_hours" INTEGER NOT NULL DEFAULT 24,
    "waba_id" TEXT,
    "phone_number_id" TEXT,
    "display_phone" TEXT,
    "verified_name" TEXT,
    "access_token_enc" TEXT,
    "app_secret_enc" TEXT,
    "verify_token" TEXT NOT NULL,
    "confirmation_template_status" TEXT,
    "reminder_template_status" TEXT,
    "last_checked_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "whatsapp_accounts_pkey" PRIMARY KEY ("business_id")
);

-- CreateTable
CREATE TABLE "whatsapp_messages" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "appointment_id" UUID,
    "kind" "WhatsappMessageKind" NOT NULL,
    "status" "WhatsappMessageStatus" NOT NULL DEFAULT 'QUEUED',
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "appointment_starts_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "provider_message_id" TEXT,
    "reason" TEXT,
    "provider_error_code" INTEGER,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_accounts_phone_number_id_key" ON "whatsapp_accounts"("phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_provider_message_id_key" ON "whatsapp_messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "whatsapp_messages_status_next_attempt_at_idx" ON "whatsapp_messages"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "whatsapp_messages_business_id_created_at_idx" ON "whatsapp_messages"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_messages_appointment_id_idx" ON "whatsapp_messages"("appointment_id");

-- AddForeignKey
ALTER TABLE "whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_appointment_id_business_id_fkey" FOREIGN KEY ("appointment_id", "business_id") REFERENCES "appointments"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;


ALTER TABLE "whatsapp_accounts"
  ADD CONSTRAINT "whatsapp_accounts_reminder_hours_chk" CHECK ("reminder_hours" BETWEEN 1 AND 72),
  -- El modo real exige todos los datos de Meta.
  ADD CONSTRAINT "whatsapp_accounts_meta_chk" CHECK (
    "mode" <> 'META' OR ("waba_id" IS NOT NULL AND "phone_number_id" IS NOT NULL AND "access_token_enc" IS NOT NULL AND "app_secret_enc" IS NOT NULL)
  );

ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_appointment_chk" CHECK (
  ("kind" = 'TEST') = ("appointment_id" IS NULL) AND ("appointment_id" IS NULL) = ("appointment_starts_at" IS NULL)
);

-- Un solo recordatorio por cita y hora: si la cita se mueve, corresponde otro.
CREATE UNIQUE INDEX "whatsapp_messages_reminder_unique" ON "whatsapp_messages"("appointment_id", "appointment_starts_at") WHERE "kind" = 'REMINDER';

ALTER TABLE "whatsapp_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "whatsapp_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "whatsapp_accounts"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());

ALTER TABLE "whatsapp_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "whatsapp_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "whatsapp_messages"
  USING (app_rls_bypass() OR "business_id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id());
