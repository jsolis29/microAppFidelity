-- SelloClub — integridad y aislamiento multi-tenant (defensa en profundidad).
-- La aplicación DEBE conectarse con un rol que NO sea superusuario ni tenga BYPASSRLS;
-- de lo contrario PostgreSQL ignora estas políticas.

-- ───────────── Contexto de tenant ─────────────
CREATE OR REPLACE FUNCTION app_current_business_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.business_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_rls_bypass() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.bypass_rls', true), '') = 'on'
$$;

-- ───────────── Restricciones CHECK ─────────────
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_subject_chk" CHECK (
  ("kind" = 'STAFF' AND "user_id" IS NOT NULL AND "customer_id" IS NULL) OR
  ("kind" = 'CUSTOMER' AND "customer_id" IS NOT NULL AND "user_id" IS NULL)
);
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_subject_chk" CHECK (
  ("user_id" IS NOT NULL)::int + ("customer_id" IS NOT NULL)::int = 1
);
ALTER TABLE "users" ADD CONSTRAINT "users_email_lower_chk" CHECK ("email" = lower("email"));
ALTER TABLE "customers" ADD CONSTRAINT "customers_email_lower_chk" CHECK ("email" = lower("email"));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_email_lower_chk" CHECK ("email" = lower("email"));

ALTER TABLE "businesses" ADD CONSTRAINT "businesses_slug_chk" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") BETWEEN 3 AND 60);
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_colors_chk" CHECK ("primary_color" ~ '^#[0-9A-Fa-f]{6}$' AND "secondary_color" ~ '^#[0-9A-Fa-f]{6}$');
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_country_chk" CHECK ("country" ~ '^[A-Z]{2}$');
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_cooldown_chk" CHECK ("stamp_cooldown_seconds" BETWEEN 0 AND 86400);

ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_stamps_chk" CHECK ("stamps_required" BETWEEN 1 AND 50);
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_dates_chk" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at");
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_limits_chk" CHECK (
  ("max_cards" IS NULL OR "max_cards" > 0) AND
  ("max_stamps_per_day" IS NULL OR "max_stamps_per_day" > 0) AND
  ("card_expiry_days" IS NULL OR "card_expiry_days" > 0) AND
  ("reward_expiry_days" IS NULL OR "reward_expiry_days" > 0)
);

ALTER TABLE "loyalty_cards" ADD CONSTRAINT "loyalty_cards_counts_chk" CHECK ("stamp_count" >= 0 AND "cycle" >= 1 AND "version" >= 0);

ALTER TABLE "stamp_transactions" ADD CONSTRAINT "stamp_transactions_delta_chk" CHECK (
  ("type" = 'STAMP' AND "delta" = 1) OR
  ("type" = 'ADJUSTMENT' AND "delta" <> 0) OR
  ("type" = 'CYCLE_RESET' AND "delta" <= 0)
);

ALTER TABLE "rewards" ADD CONSTRAINT "rewards_redeemed_chk" CHECK (
  ("status" = 'REDEEMED') = ("redeemed_at" IS NOT NULL)
);

ALTER TABLE "wallet_sync_events" ADD CONSTRAINT "wallet_sync_events_attempts_chk" CHECK ("attempts" >= 0);

-- Una sola tarjeta ACTIVA por cliente y programa.
CREATE UNIQUE INDEX "loyalty_cards_one_active_per_program"
  ON "loyalty_cards" ("program_id", "profile_id") WHERE "status" = 'ACTIVE';

-- Una sola membresía OWNER activa por negocio.
CREATE UNIQUE INDEX "business_memberships_one_owner"
  ON "business_memberships" ("business_id") WHERE "role" = 'OWNER' AND "status" = 'ACTIVE';

-- Una sola invitación pendiente por correo y negocio.
CREATE UNIQUE INDEX "invitations_one_pending"
  ON "invitations" ("business_id", "email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;

-- Las FKs compuestas (id, business_id) que impiden referencias entre tenants están en schema.prisma.

-- ───────────── Row Level Security ─────────────
ALTER TABLE "businesses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "businesses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "businesses"
  USING (app_rls_bypass() OR "id" = app_current_business_id())
  WITH CHECK (app_rls_bypass() OR "id" = app_current_business_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'business_settings', 'business_memberships', 'invitations', 'loyalty_programs',
    'customer_business_profiles', 'loyalty_cards', 'stamp_transactions', 'rewards',
    'wallet_passes', 'apple_device_registrations', 'wallet_sync_events', 'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY "tenant_isolation" ON %I USING (app_rls_bypass() OR "business_id" = app_current_business_id()) WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id())',
      t
    );
  END LOOP;
END $$;

-- Clientes: un negocio solo ve clientes con perfil en su negocio; solo la plataforma crea/modifica.
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_visibility" ON "customers"
  USING (
    app_rls_bypass() OR EXISTS (
      SELECT 1 FROM "customer_business_profiles" p
      WHERE p."customer_id" = "customers"."id" AND p."business_id" = app_current_business_id()
    )
  )
  WITH CHECK (app_rls_bypass());
