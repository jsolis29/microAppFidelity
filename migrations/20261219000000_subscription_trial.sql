-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "paid_until" TIMESTAMPTZ(3),
ADD COLUMN     "trial_ends_at" TIMESTAMPTZ(3);

-- ───────────────────────── Escrito a mano ─────────────────────────
-- Suscripción: un negocio tiene acceso mientras now() < max(trial_ends_at, paid_until).
-- Los negocios nuevos reciben trial_ends_at = now() + días de prueba (configuración global).

-- Backfill (no destructivo, aprobado explícitamente): los negocios que ya existen al aplicar
-- esta migración se consideran PAGADOS por un año desde hoy, para no bloquear a nadie.
-- Solo toca filas sin datos de suscripción, así que reaplicarla a mano no extiende nada.
-- `businesses` tiene RLS FORZADO: si el rol que migra no es superusuario, activamos el bypass
-- de la sesión (mismo mecanismo que withPlatform) y lo restauramos al terminar.
SELECT set_config('app.bypass_rls', 'on', false);
UPDATE "businesses"
   SET "paid_until" = now() + interval '1 year'
 WHERE "paid_until" IS NULL AND "trial_ends_at" IS NULL;
SELECT set_config('app.bypass_rls', '', false);
