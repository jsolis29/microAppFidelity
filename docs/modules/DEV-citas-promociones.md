# Módulos: Citas de barbería y Promociones + WhatsApp — Análisis técnico

> Autor: Loyalty Senior Developer · Rama: `feature/barberia-citas-promociones` · Fecha: 2026-12-14
> Estado: **análisis y diseño**. No se modificó código, esquema ni migraciones.
> Los detalles de producto (reglas finas, textos, prioridades) los define el PO; este documento fija
> la arquitectura para soportarlos sin romper las reglas de `CLAUDE.md`.

### Estado de implementación

| Incremento (numeración del PO) | Estado | Notas |
|---|---|---|
| **INC-01 Catálogo de barbería** | ✅ Implementado el 2026-12-14, pendiente de PR | Migración `20261214000000_barbershop_catalog`; módulo `src/server/modules/barbershop/`; UI `/panel/[slug]/barberia`; anulación en `/admin/negocios/[id]`. |
| **INC-02 Horarios, días libres y disponibilidad** | ✅ Implementado el 2026-12-15, pendiente de PR y revisión del PO | Migración `20261215000000_barbershop_schedules`; `barbershop/scheduling.ts` (puro) y `barbershop/scheduling-service.ts`; UI `/panel/[slug]/barberia/[professionalId]`. |
| **INC-03 Agenda del día** | ✅ Implementado el 2026-12-16, pendiente de PR y revisión del PO | Migración `20261216000000_barbershop_appointments` (tabla `appointments`, EXCLUDE con `btree_gist`, índice único de nombres activos); `barbershop/appointments.ts` (puro), `barbershop/agenda-service.ts`, `barbershop/tx-helpers.ts`; UI `/panel/[slug]/agenda`, `/agenda/nueva`, `/agenda/[appointmentId]`. |
| **INC-04 Estados, asistencias y visitas** | ✅ Implementado el 2026-12-17, pendiente de PR y revisión del PO | Migración `20261217000000_barbershop_attendance` (columnas de asistencia, `appointment_events` de solo inserción, vista `customer_visits`); `barbershop/visits.ts`, `barbershop/attendance-hooks.ts`; UI `/agenda` (Completar, No asistió), `/agenda/sin-cita`, historial en `/agenda/[appointmentId]`, visitas en la ficha del cliente. |
| **INC-05 Sello al completar la cita** | ✅ Implementado el 2026-12-18, pendiente de PR y revisión del PO | Migración `20261218000000_appointment_stamps`; `loyalty/service.ts` (`addStampTx`), `barbershop/appointment-stamps.ts` (puro), `barbershop/appointment-stamp-service.ts`; UI "Dar sello" en `/agenda` y `/agenda/[appointmentId]`, "Sello por cita" en `/barberia`. Ver "Diferencias de INC-05". |
| **INC-06 Dashboard de citas** | ✅ Implementado el 2026-12-14, pendiente de PR y revisión del PO | Sin migración. `barbershop/stats.ts` (puro), `barbershop/stats-service.ts` (`getAppointmentStats`, `getAgendaTodaySummary`); UI "Hoy en la agenda" en `/panel/[slug]` y `/panel/[slug]/agenda/indicadores`. Ver "Notas de INC-06". |
| **INC-08 Promociones: CRUD y ciclo de vida** | ✅ Implementado el 2026-12-14, aprobado por el PO | Migración `20261221000000_promotions`; `promotions/domain.ts` (puro), `promotions/schemas.ts`, `promotions/service.ts`; UI `/panel/[slug]/promociones`, `/promociones/nueva`, `/promociones/[promotionId]`. Ver "Notas de INC-08". |
| **INC-09 Segmentos y contactables + "no contactar"** | ✅ Implementado el 2026-12-14, aprobado por el PO | Migración `20261222000000_contact_exclusions`; `messaging/segments-domain.ts` (puro), `messaging/segments.ts`, `messaging/exclusions.ts`; UI `/panel/[slug]/promociones/segmentos`, `/promociones/no-contactar` y "No contactar" en la ficha del cliente. Ver "Notas de INC-09". |
| **INC-10 Compositor, variables y vista previa** | ✅ Aprobado por el PO | Migración `20261223000000_campaigns`; `messaging/composer-domain.ts` (puro), `messaging/campaigns.ts`; UI "Campañas por WhatsApp" en `/promociones/[promotionId]`, `/[promotionId]/campanas/nueva` y `/[promotionId]/campanas/[campaignId]`. Ver "Notas de INC-10". |
| **INC-11 Envío manual asistido (wa.me), frecuencia y deduplicación** | ✅ Implementado el 2026-12-15, en revisión del PO | Migración `20261224000000_campaign_recipients`; `messaging/send-domain.ts` (puro), `messaging/campaign-send.ts`; "Preparar envío" en el compositor y detalle `/[promotionId]/campanas/[campaignId]/envio`. Ver "Notas de INC-11". |
| INC-12 … INC-21 | Pendiente | Ver `PO-citas-promociones.md §3`. |

Diferencias de INC-01 respecto del diseño de abajo (decisiones reconciliadas con el PO):
- Activación: `business_settings.appointments_enabled BOOLEAN NULL` (null = según categoría BARBERSHOP; true/false = anulación del
  super admin), en lugar del flag con default `false` + backfill de §2.2/§9-D1. No hace falta backfill.
- Permisos implementados por ahora: `appointment:read` (OWNER, MANAGER, EMPLOYEE, SUPER_ADMIN) y `schedule:manage`
  (OWNER, MANAGER, SUPER_ADMIN), que cubre barberos y servicios. `appointment:manage` y el resto llegan con sus incrementos.
- `Professional` mínimo: `name`, `active`, `sortOrder` (sin `displayName`, `color` ni `membershipId` todavía).
  `CatalogService` exige duración en múltiplos de 5 (CHECK) y nombre único por negocio sin distinguir mayúsculas
  (índice `catalog_services_name_unique` sobre `lower(btrim(name))`).
- Aún no se crea `btree_gist` ni la constraint de solapamiento (llegan con la agenda).

Diferencias de INC-02 respecto del diseño de abajo:
- `weekday` 0 = domingo … 6 = sábado (como `getUTCDay()` y `EXTRACT(DOW)`); la UI muestra lunes primero.
- Sin EXCLUDE en `professional_schedules`: el solape lo valida el servicio con el barbero bloqueado (`FOR UPDATE`) y el horario
  se reemplaza completo en una transacción. Así `btree_gist` entra una sola vez, en INC-03, con las citas.
- `professional_time_off.professional_id` es obligatorio (no hay todavía "negocio cerrado" sin barbero).
- `getAvailability` usa paso fijo de 15 min (`DEFAULT_SLOT_STEP`; `appointment_step_minutes` no existe aún) y no limita la ventana de
  60 días (CIT-RN-11): eso se aplica al crear citas en INC-03. Barbero/servicio inactivo devuelve lista vacía con
  `unavailableReason`, no NOT_FOUND.
- Corrección tras la revisión del PO (INC-02): `availableSlots` (A) fusiona en UTC los turnos del día que se tocan o
  solapan antes de encajar el servicio (09:00–12:00 + 12:00–18:00 ofrece 11:45 para 30 min), y (B) alinea los inicios a la
  rejilla local de `stepMinutes` desde la medianoche (un turno que empieza 09:05 ofrece primero 09:15), evaluada en hora de pared
  (en el retroceso de otoño la hora repetida ofrece sus dos ocurrencias). `stepMinutes` debe ser múltiplo de 5.

Diferencias de INC-03 respecto del diseño de abajo:
- Tabla `appointments` con identidad del cliente: `profile_id` **o** `guest_name` (+ `guest_phone` opcional), por CHECK
  `appointments_identity_chk`; el walk-in no crea `Customer` (decisión aprobada). Copia de `service_name`, `duration_minutes`
  y `price_cents` al reservar; CHECK de coherencia `ends_at - starts_at = duration_minutes`.
- Estados del enum completos (`PENDING, CONFIRMED, COMPLETED, CANCELLED, NO_SHOW`), pero INC-03 solo usa
  PENDIENTE → CONFIRMADA y PENDIENTE/CONFIRMADA → CANCELADA. Reprogramar devuelve la cita a PENDIENTE. Confirmar o cancelar dos
  veces es idempotente (no repite auditoría); desde CANCELADA es PRECONDITION_FAILED.
- Doble reserva: `appointments_no_overlap` `EXCLUDE USING gist (business_id =, professional_id =, tstzrange(starts_at, ends_at, '[)') &&)
  WHERE status IN ('PENDING','CONFIRMED')`. El servicio además bloquea al barbero (`FOR UPDATE`) y valida contra la
  disponibilidad; si la EXCLUDE salta igual (SQLSTATE 23P01, `isExclusionViolation`) responde CONFLICT. Ocupado → CONFLICT;
  fuera de horario, día libre o fuera de la rejilla de 15 min → VALIDATION.
- `getAvailability` (vista previa del barbero) descuenta las citas activas pero no aplica la ventana de 60 días; `findSlots`
  (reserva) sí la aplica.
- Permiso único `appointment:manage` (OWNER, MANAGER, EMPLOYEE) para crear, editar, reprogramar, confirmar y cancelar; el
  super admin no opera la agenda. La búsqueda de clientes exige además `customer:read`.
- Barberos: índice único parcial `professionals_active_name_unique` sobre `(business_id, lower(btrim(name))) WHERE active`.
- Avisos de citas afectadas: `setProfessionalActive`, `setCatalogServiceActive`, `replaceWeeklySchedule` y `addTimeOff`
  devuelven `{ affectedAppointments, firstAffectedDate }` (citas futuras activas que dejan de encajar); no se cancelan.
  La UI lo muestra como toast con enlace "Ver citas afectadas"; el catálogo muestra el conteo en el diálogo de desactivar.

---

## 1. Análisis del repositorio

### 1.1 Stack y patrones verificados

| Pieza | Archivo | Qué reutilizamos |
|---|---|---|
| Contexto RLS | `src/server/db/tenant.ts` | `withTenant(businessId, fn)`, `withPlatform(fn)`, `switchToTenant(tx, id)` (usado en `joinProgram` para operaciones mixtas plataforma → tenant). Timeout de transacción 10 s por defecto. |
| Cliente Prisma | `src/server/db/client.ts` | `PrismaPg` con `-c TimeZone=UTC`. `relationJoins` activo en `prisma/schema.prisma` (evita consultas superpuestas en la conexión de la transacción). |
| RBAC | `src/server/auth/rbac.ts` | `PERMISSIONS`, `ROLE_PERMISSIONS`, `SUPER_ADMIN_PERMISSIONS`, `can()`, `assertPermission()` (NOT_FOUND si no hay relación con el negocio; negocio no ACTIVE ⇒ solo permisos de super admin). |
| Errores | `src/server/lib/errors.ts` | `AppError`, `errors.{notFound,conflict,precondition,rateLimited,notConfigured}`, `ActionResult`. Código `INTEGRATION_NOT_CONFIGURED` (503) ya existe: sirve para Cloud API sin credenciales. |
| Validación | `src/server/lib/validation.ts` | `parseInput`, `uuidSchema`, `paginationSchema`, `toPage`, `formToObject`, `optionalText`. |
| Server Actions | `src/server/web/action.ts` | `runAction(name, fn)` (deja pasar `redirect()`). |
| Scope de panel | `src/app/panel/[slug]/actions.ts` (`scope(slug)`), `src/server/web/session.ts` (`requireBusiness`, `requestContext`) | El `businessId` sale del slug + membresía, nunca del formulario. |
| Auditoría | `src/server/lib/audit.ts` | `audit(tx, actor, {businessId, action, entityType, entityId, metadata, ip})` en la misma transacción. Metadata **sin PII**. |
| Rate limit | `src/server/lib/rate-limit.ts` | `enforceRateLimit(key, limit, windowSeconds)` sobre `rate_limit_buckets`. |
| Unicidad | `src/server/lib/db-errors.ts` | `isUniqueViolation(err, target)`. **Falta** un `isExclusionViolation` (SQLSTATE `23P01`). |
| Sellos | `src/server/modules/loyalty/service.ts` | `addStamp`, `adjustStamps`, `redeemReward`, `lockCard` (privada, `SELECT … FOR UPDATE`), idempotencia por `@@unique([businessId, idempotencyKey])` en `stamp_transactions`, regex de clave `^[A-Za-z0-9_-]{16,80}$`. |
| Reglas puras | `src/server/modules/loyalty/domain.ts` | `evaluateStamp`, `applyStamp`, `STAMP_DENIAL_MESSAGE`, `addDays`, `programAvailability`. |
| Tarjetas/clientes | `src/server/modules/cards/service.ts` | `issueCardTx(tx, …)`, `joinProgram` (alta con `withPlatform` + `switchToTenant` porque `customers` solo se crea con bypass), `anonymizeCustomer`, `listCustomers`, `getCustomerDetail`. |
| Outbox | `src/server/wallet/outbox.ts`, `src/server/wallet/service.ts` | `enqueueWalletSync(tx, …)`; `processWalletSyncBatch` con `FOR UPDATE SKIP LOCKED`, `backoffMs`, `MAX_SYNC_ATTEMPTS = 8`, estados `SyncStatus` (PENDING/PROCESSING/SUCCEEDED/FAILED/DEAD), `RetryableError`. Patrón a copiar para mensajería. |
| Worker / cron | `scripts/worker.ts`, `src/app/api/cron/wallet-sync/route.ts` | Bucle con intervalo y endpoint `Bearer CRON_SECRET`. Se añadiría un segundo lote (mensajes). |
| Reportes | `src/server/modules/reports/service.ts` | `getDashboardStats` (permiso `card:read`), `getReports` (`report:read`), SQL crudo con `AT TIME ZONE ${tz}` y `generate_series`. |
| Categoría | `src/server/modules/businesses/schemas.ts` (`category: z.enum(BusinessCategory)`), `updateBusiness` (permiso `business:update`) | `BARBERSHOP` ya existe en `BusinessCategory`; OWNER/MANAGER pueden cambiarla. |
| Ajustes | `BusinessSettings` (`stampCooldownSeconds`, `locale`), `updateBusinessSettings` | Lugar natural para flags y límites nuevos. |
| UI | `src/components/ui/*` | `ActionForm`, `SubmitButton`, `useFieldErrors`, `TextField`, `TextAreaField`, `SelectField`, `CheckboxField`, `ConfirmAction`, `PageHeader`, `EmptyState`, `StatGrid`, `StatCard`, `Alert`, `Pagination`, `Table…`, `StatusBadge`, `SearchBar`; gráfico `src/components/charts/bar-series.tsx`. |
| Navegación | `src/app/panel/[slug]/layout.tsx` | Ítems condicionados por `can(...)`; barra móvil filtrada por href. Íconos en `src/components/shell/nav.tsx`. |
| i18n | `src/i18n/es.ts` | `nav.*`, `enums.*`. Hay que añadir enums nuevos (estados de cita, promoción, campaña, mensaje, consentimiento). |
| Pruebas | `tests/support/factories.ts` | `createTenantWithStaff`, `createActiveProgram`, `actorFor`, `ctx`, `key()`. Integración contra PostgreSQL real (`tests/support/global-setup.ts`). |
| Seguridad BD | `tests/integration/db-security.test.ts`, `tenant-isolation.test.ts`, `pg-concurrency.test.ts` | Plantillas para RLS, IDOR, FKs compuestas y consultas en serie. |

### 1.2 Hechos relevantes para el diseño

- **Migraciones y rol**: las migraciones (`prisma migrate deploy`) corren con el **mismo rol de la app**, dueño de la BD,
  sin SUPERUSER ni BYPASSRLS (`scripts/embedded-pg.ts`, `.github/workflows/ci.yml`, `docs/DEPLOYMENT.md §1`).
  Por eso la migración `20261209000100_security` **no tiene GRANTs**: el rol es dueño de las tablas y
  `FORCE ROW LEVEL SECURITY` le aplica igual. Las tablas nuevas siguen ese patrón (sin GRANTs).
- **Patrón RLS**: política única `"tenant_isolation"` `USING/WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id())`
  aplicada en un bloque `DO $$ … FOREACH t IN ARRAY … $$`. Se reutiliza tal cual en una migración nueva.
- **btree_gist (verificado el 2026-12-14)**: los binarios de `@embedded-postgres/windows-x64` incluyen `btree_gist` 1.8 y su
  `.control` declara `trusted = true`. Probé en un PostgreSQL embebido efímero, con el rol `selloclub_app` (rolsuper=false,
  rolbypassrls=false, dueño de la BD): `CREATE EXTENSION btree_gist` **funciona**, y la restricción
  `EXCLUDE USING gist (business_id WITH =, barber_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status IN (...))`
  acepta citas contiguas (10:00–10:30 y 10:30–11:00), ignora las canceladas y rechaza el solape con **SQLSTATE 23P01**.
  CI usa `postgres:18` (imagen oficial con contrib) y el rol es dueño de `selloclub_test` ⇒ debería funcionar igual
  (se confirmará en el primer PR). En producción gestionada hay que verificarlo (ver §7).
- **`Customer.email` es obligatorio y único** y `customers` solo admite escritura con bypass (`WITH CHECK (app_rls_bypass())`).
  Un negocio no puede crear clientes globales desde `withTenant`; un "walk-in" sin correo no puede tener perfil hoy.
- **`CustomerBusinessProfile.phone`** es texto libre (`/^[+0-9 ()-]*$/`, máx. 30) y opcional ⇒ no sirve tal cual para WhatsApp.
- **`marketingOptIn`** es un booleano sin fecha, fuente ni canal; el texto del formulario es "Quiero recibir novedades de X"
  (`src/app/(public)/n/[slug]/p/[programId]/join-form.tsx`). `anonymizeCustomer` lo pone en `false`.
- **No hay cumpleaños** en el modelo. **No hay cifrado en reposo** de secretos por negocio (los de wallets son variables de entorno de plataforma).
- `addStamp` abre su **propia** transacción y **lanza** `PRECONDITION_FAILED` ante una denegación (cooldown, límite diario,
  recompensa pendiente). Para integrarlo con la cita hay que extraer una variante que reciba `tx` (ver §5).
- `business_memberships` y `stamp_transactions` **no** tienen `@@unique([id, businessId])`, necesario para FKs compuestas
  hacia ellas (se añade, es aditivo).

---

## 2. Modelo de datos propuesto

Todo lo de esta sección es **aditivo** (tablas, enums, columnas opcionales/con default, índices, constraints sobre tablas nuevas),
salvo donde se marca ⚠️. Ninguna columna existente se elimina ni cambia de tipo.

### 2.1 Enums nuevos

```prisma
enum AppointmentStatus { PENDING CONFIRMED COMPLETED CANCELLED NO_SHOW }
enum AppointmentSource { STAFF WALK_IN PUBLIC }          // PUBLIC: reserva en línea (fase posterior)
enum StampOutcome      { GRANTED REPLAYED NO_CARD NO_PROFILE DENIED NOT_APPLICABLE }
enum PromotionType     { PERCENT_OFF AMOUNT_OFF FREE_SERVICE BUNDLE CUSTOM }
enum PromotionStatus   { DRAFT ACTIVE PAUSED ENDED ARCHIVED }
enum CampaignStatus    { DRAFT PREPARED COMPLETED CANCELLED }
enum MessageChannel    { WHATSAPP }
enum MessageStatus     { PREPARED OPENED CONFIRMED_SENT SKIPPED FAILED QUEUED SENT DELIVERED READ }
//                       ^ manual ──────────────────────────────────  ^ Cloud API (futuro, sin uso en MVP)
enum ConsentChannel    { WHATSAPP EMAIL GENERAL }        // GENERAL = opt-in heredado "novedades"
enum ConsentAction     { GRANTED WITHDRAWN }
enum ConsentSource     { JOIN_FORM STAFF_RECORDED CUSTOMER_PORTAL WHATSAPP_REPLY PRIVACY_REQUEST LEGACY_BACKFILL }
enum TemplateCategory  { MARKETING UTILITY }             // alineado con categorías de Meta
```

### 2.2 Citas

```prisma
model BusinessSettings {            // columnas nuevas (aditivas, con default)
  appointmentsEnabled      Boolean @default(false) @map("appointments_enabled")
  appointmentStepMinutes   Int     @default(15)    @map("appointment_step_minutes")
  appointmentProgramId     String? @map("appointment_program_id") @db.Uuid   // programa que recibe el sello por cita
  marketingMaxPer7Days     Int     @default(2)     @map("marketing_max_per_7_days")
  marketingMinHoursBetween Int     @default(48)    @map("marketing_min_hours_between")
}

/// Profesional que atiende (barbero/estilista). NO es un usuario: puede vincularse a una membresía.
model Professional {
  id           String   @id @default(uuid(7)) @db.Uuid
  businessId   String   @map("business_id") @db.Uuid
  displayName  String   @map("display_name")
  membershipId String?  @map("membership_id") @db.Uuid    // FK compuesta (membershipId, businessId)
  color        String   @default("#111827")
  active       Boolean  @default(true)
  sortOrder    Int      @default(0) @map("sort_order")
  createdAt    DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt    DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)
  membership   BusinessMembership? @relation(fields: [membershipId, businessId], references: [id, businessId], onDelete: Restrict)
  @@unique([id, businessId])
  @@index([businessId, active])
  @@map("professionals")
}

/// Horario semanal en hora LOCAL del negocio (Business.timezone). Varias filas por día = turnos partidos.
model ProfessionalSchedule {
  id, businessId, professionalId
  weekday     Int  // 0=domingo … 6=sábado
  startMinute Int  @map("start_minute")   // minutos desde 00:00 local
  endMinute   Int  @map("end_minute")
  @@index([professionalId, weekday])
  @@map("professional_schedules")
}

/// Días libres / bloqueos (instantes UTC). professionalId null = negocio cerrado.
model ProfessionalTimeOff {
  id, businessId, professionalId String?, startsAt, endsAt, reason String?, createdById String?
  @@index([businessId, startsAt])
  @@map("professional_time_off")
}

/// Servicio del catálogo ("Corte", "Barba"). Nombre de modelo evita choque con "service" de la capa de servicios.
model CatalogService {
  id, businessId, name, description String?, durationMinutes Int, priceCents Int, active Boolean @default(true), sortOrder Int
  @@unique([id, businessId])
  @@unique([businessId, name])
  @@map("catalog_services")
}

/// (Fase 2, opcional) qué profesional ofrece qué servicio. Sin filas = todos ofrecen todo.
model ProfessionalService { businessId, professionalId, serviceId  @@id([professionalId, serviceId]) @@map("professional_services") }

model Appointment {
  id              String            @id @default(uuid(7)) @db.Uuid
  businessId      String            @map("business_id") @db.Uuid
  professionalId  String            @map("professional_id") @db.Uuid
  serviceId       String            @map("service_id") @db.Uuid
  profileId       String?           @map("profile_id") @db.Uuid    // null = walk-in sin perfil
  guestName       String?           @map("guest_name")
  guestPhoneE164  String?           @map("guest_phone_e164")
  startsAt        DateTime          @map("starts_at") @db.Timestamptz(3)
  endsAt          DateTime          @map("ends_at") @db.Timestamptz(3)
  // Snapshots: cambios posteriores del catálogo no alteran la cita ni los KPIs históricos.
  serviceName     String            @map("service_name")
  durationMinutes Int               @map("duration_minutes")
  priceCents      Int               @map("price_cents")
  status          AppointmentStatus @default(PENDING)
  source          AppointmentSource @default(STAFF)
  notes           String?
  promotionId     String?           @map("promotion_id") @db.Uuid
  createdById     String?           @map("created_by_id") @db.Uuid
  confirmedAt, completedAt, cancelledAt, noShowAt  DateTime? @db.Timestamptz(3)
  cancelReason    String?           @map("cancel_reason")
  completedById   String?           @map("completed_by_id") @db.Uuid
  stampOutcome    StampOutcome?     @map("stamp_outcome")
  stampDenial     String?           @map("stamp_denial")            // código StampDenial si DENIED
  stampTransactionId String?        @unique @map("stamp_transaction_id") @db.Uuid
  version         Int               @default(0)
  createdAt, updatedAt
  professional Professional            @relation(fields: [professionalId, businessId], references: [id, businessId], onDelete: Restrict)
  service      CatalogService          @relation(fields: [serviceId, businessId],      references: [id, businessId], onDelete: Restrict)
  profile      CustomerBusinessProfile? @relation(fields: [profileId, businessId],     references: [id, businessId], onDelete: Cascade)
  promotion    Promotion?              @relation(fields: [promotionId, businessId],    references: [id, businessId], onDelete: SetNull)
  stampTx      StampTransaction?       @relation(fields: [stampTransactionId, businessId], references: [id, businessId], onDelete: SetNull)
  @@unique([id, businessId])
  @@index([businessId, startsAt])
  @@index([professionalId, startsAt])
  @@index([profileId, startsAt])
  @@index([businessId, status, startsAt])
  @@map("appointments")
}
```

Aditivos sobre tablas existentes (solo índices únicos, no cambian datos):
- `BusinessMembership`: `@@unique([id, businessId])`.
- `StampTransaction`: `@@unique([id, businessId])`.
- `CustomerBusinessProfile`: columna `phoneE164 String? @map("phone_e164")` + `@@index([businessId, phoneE164])`.

> Nota Prisma: con `onDelete: SetNull` en FK compuesta, Postgres pondría NULL también en `business_id` (NOT NULL) y fallaría.
> Para `promotionId` y `stampTransactionId` usar `ON DELETE SET NULL ("promotion_id")` (sintaxis PG15+) en SQL a mano,
> o `Restrict`. Recomendado: `Restrict` (promociones se archivan, transacciones no se borran salvo cascada de negocio).

### 2.3 Promociones, segmentos, plantillas, campañas, mensajes, consentimiento

```prisma
model Promotion {
  id, businessId, name, description String?, type PromotionType
  benefitText    String  @map("benefit_text")         // lo que ve el cliente
  percentOff     Int?    @map("percent_off")
  amountOffCents Int?    @map("amount_off_cents")
  serviceId      String? @map("service_id") @db.Uuid  // FREE_SERVICE / ámbito
  startsAt, endsAt DateTime?, status PromotionStatus @default(DRAFT), terms String?, createdById String?
  @@unique([id, businessId]) @@index([businessId, status]) @@map("promotions")
}

/// Reglas validadas con Zod (unión discriminada, versionada). Se recalcula al preparar la campaña.
model Segment { id, businessId, name, rules Json, createdById, createdAt, updatedAt  @@unique([id, businessId]) @@map("segments") }

model MessageTemplate {
  id, businessId, name, channel MessageChannel @default(WHATSAPP), category TemplateCategory @default(MARKETING)
  language String @default("es"), body String          // "Hola {{nombre}}, …"
  externalName String?, externalStatus String?          // Cloud API (futuro): nombre/estado en Meta
  archivedAt DateTime?
  @@unique([id, businessId]) @@unique([businessId, name]) @@map("message_templates")
}

model Campaign {
  id, businessId, name, promotionId String?, templateId String, segmentId String?
  segmentSnapshot Json @map("segment_snapshot")       // reglas usadas + conteos (auditoría)
  status CampaignStatus @default(DRAFT), createdById, preparedAt DateTime?, completedAt DateTime?
  @@unique([id, businessId]) @@index([businessId, createdAt]) @@map("campaigns")
}

/// Un mensaje por destinatario. Sirve para manual (wa.me) y, a futuro, Cloud API.
model OutboundMessage {
  id, businessId, campaignId String?, profileId String
  channel MessageChannel, phoneE164 String @map("phone_e164"), renderedBody String @map("rendered_body")
  status MessageStatus @default(PREPARED)
  openedAt, confirmedAt DateTime?, confirmedById String?, skippedReason String?
  provider String? , providerMessageId String? @unique @map("provider_message_id"), errorCode String?, errorMessage String?
  sentAt, deliveredAt, readAt, failedAt DateTime?
  createdAt, updatedAt
  @@unique([campaignId, profileId])                      // dedup dentro de la campaña
  @@index([businessId, profileId, createdAt])            // frequency cap
  @@index([campaignId, status])
  @@map("outbound_messages")
}

/// Libro mayor de consentimiento (append-only). Estado vigente = última fila por (perfil, canal).
model ConsentRecord {
  id, businessId, profileId, channel ConsentChannel, action ConsentAction, source ConsentSource
  evidence    String?   // versión de términos / texto mostrado / id de mensaje entrante
  recordedById String?  @map("recorded_by_id") @db.Uuid
  ip          String?
  createdAt
  @@index([businessId, profileId, channel, createdAt])
  @@map("consent_records")
}
```

Todas con `business_id`, FKs compuestas `(x_id, business_id)` hacia sus padres y `onDelete: Cascade` desde `Business`.
`CustomerBusinessProfile.marketingOptIn` **se conserva** como proyección en caché (se actualiza en la misma transacción que el
ledger) para no romper `joinProgram`, `getCustomerDetail` ni la exportación.

### 2.4 Migraciones SQL a mano (nueva migración `*_appointments_security` y `*_messaging_security`)

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- trusted desde PG13; verificado con el rol de la app

-- CHECKs
ALTER TABLE "catalog_services" ADD CONSTRAINT "catalog_services_values_chk"
  CHECK ("duration_minutes" BETWEEN 5 AND 480 AND "price_cents" >= 0 AND length(trim("name")) > 0);
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_range_chk"
  CHECK ("weekday" BETWEEN 0 AND 6 AND "start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");
ALTER TABLE "professional_time_off" ADD CONSTRAINT "professional_time_off_range_chk" CHECK ("ends_at" > "starts_at");
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_time_chk" CHECK (
  -- timestamptz - timestamptz es IMMUTABLE (timestamptz + interval es solo STABLE).
  "ends_at" > "starts_at" AND extract(epoch FROM ("ends_at" - "starts_at")) = "duration_minutes" * 60
  AND "duration_minutes" BETWEEN 5 AND 480 AND "price_cents" >= 0);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_who_chk" CHECK ("profile_id" IS NOT NULL OR "guest_name" IS NOT NULL);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_status_ts_chk" CHECK (
  ("status" = 'COMPLETED') = ("completed_at" IS NOT NULL) AND
  ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL) AND
  ("status" = 'NO_SHOW')   = ("no_show_at"  IS NOT NULL));
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_phone_chk" CHECK ("guest_phone_e164" IS NULL OR "guest_phone_e164" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "customer_business_profiles" ADD CONSTRAINT "cbp_phone_e164_chk" CHECK ("phone_e164" IS NULL OR "phone_e164" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_phone_chk" CHECK ("phone_e164" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_confirmed_chk" CHECK (
  ("status" = 'CONFIRMED_SENT') <= ("confirmed_at" IS NOT NULL));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_values_chk" CHECK (
  ("ends_at" IS NULL OR "starts_at" IS NULL OR "ends_at" > "starts_at") AND
  ("type" <> 'PERCENT_OFF'  OR "percent_off" BETWEEN 1 AND 100) AND
  ("type" <> 'AMOUNT_OFF'   OR "amount_off_cents" > 0) AND
  ("type" <> 'FREE_SERVICE' OR "service_id" IS NOT NULL));
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_marketing_chk" CHECK (
  "marketing_max_per_7_days" BETWEEN 0 AND 14 AND "marketing_min_hours_between" BETWEEN 0 AND 720
  AND "appointment_step_minutes" IN (5, 10, 15, 20, 30, 60));

-- Sin doble reserva por profesional (incluye COMPLETED: el tiempo ya se consumió).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap" EXCLUDE USING gist (
  "business_id" WITH =, "professional_id" WITH =,
  tstzrange("starts_at", "ends_at", '[)') WITH &&
) WHERE ("status" IN ('PENDING', 'CONFIRMED', 'COMPLETED'));

-- Horario semanal sin solapes por profesional y día.
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_no_overlap" EXCLUDE USING gist (
  "professional_id" WITH =, "weekday" WITH =, int4range("start_minute", "end_minute", '[)') WITH &&);

-- Una sola vinculación por membresía.
CREATE UNIQUE INDEX "professionals_one_per_membership" ON "professionals" ("membership_id") WHERE "membership_id" IS NOT NULL;

-- Ledger de consentimiento: inmutable (UPDATE prohibido). DELETE se permite para la cascada de purga del negocio.
CREATE OR REPLACE FUNCTION consent_records_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'consent_records es de solo inserción'; END $$;
CREATE TRIGGER consent_records_no_update BEFORE UPDATE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION consent_records_immutable();

-- RLS: mismo patrón que 20261209000100_security
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['professionals','professional_schedules','professional_time_off','catalog_services',
    'professional_services','appointments','promotions','segments','message_templates','campaigns',
    'outbound_messages','consent_records'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "tenant_isolation" ON %I USING (app_rls_bypass() OR "business_id" = app_current_business_id()) WITH CHECK (app_rls_bypass() OR "business_id" = app_current_business_id())', t);
  END LOOP; END $$;
```

Datos (no destructivos, en la misma migración o en un script idempotente en `scripts/`):
- `UPDATE business_settings SET appointments_enabled = true FROM businesses b WHERE b.id = business_id AND b.category = 'BARBERSHOP'` (decisión §9-D1).
- Backfill de consentimiento: por cada perfil con `marketing_opt_in = true` y sin anonimizar, insertar
  `GRANTED / GENERAL / LEGACY_BACKFILL` con `created_at = profile.created_at` (decisión §9-D5: **no** se convierte en consentimiento WhatsApp).
- `phone_e164`: backfill **best-effort** en un script (`scripts/backfill-phones.ts`) usando la función pura de §4; lo que no normalice queda NULL.

Vista de visitas (opcional, para segmentos):
```sql
CREATE VIEW customer_visits WITH (security_invoker = true) AS
  SELECT a.business_id, a.profile_id, a.completed_at AS visited_at, 'APPOINTMENT' AS source, a.id AS ref_id
    FROM appointments a WHERE a.status = 'COMPLETED' AND a.profile_id IS NOT NULL
  UNION ALL
  SELECT s.business_id, c.profile_id, s.created_at, 'STAMP', s.id
    FROM stamp_transactions s JOIN loyalty_cards c ON c.id = s.card_id
   WHERE s.type = 'STAMP' AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.stamp_transaction_id = s.id);
```
`security_invoker` (PG15+) hace que la RLS de las tablas base aplique al usuario que consulta. "Visita" = cita completada ∪ sello
no originado por cita (no se cuentan dos veces). No se crea una tabla `visits`: sería un duplicado del libro mayor (§9-D4).

---

## 3. Permisos RBAC nuevos

Añadir a `PERMISSIONS` en `src/server/auth/rbac.ts`:

| Permiso | OWNER | MANAGER | EMPLOYEE | SUPER_ADMIN | Uso |
|---|:-:|:-:|:-:|:-:|---|
| `appointment:read` | ✓ | ✓ | ✓ | ✓ | Ver agenda y citas |
| `appointment:manage` | ✓ | ✓ | ✓ | — | Crear, reprogramar, confirmar, cancelar, no-show, completar (operación de caja; super admin no opera, igual que `stamp:create`) |
| `schedule:manage` | ✓ | ✓ | — | ✓ | Profesionales, horarios, días libres, catálogo de servicios, ajustes de agenda |
| `promotion:manage` | ✓ | ✓ | — | ✓ | Promociones |
| `campaign:manage` | ✓ | ✓ | — | — | Segmentos, plantillas, preparar campañas |
| `campaign:send` | ✓ | ✓ | — | — | Abrir wa.me y confirmar envío (decisión §9-D7 si se habilita a EMPLOYEE) |
| `consent:manage` | ✓ | ✓ | ✓ | — | Registrar consentimiento/retiro dictado por el cliente en caja (retirar siempre debe ser fácil) |
| `integration:manage` | ✓ | — | — | ✓ | Conectar WhatsApp Cloud API (futuro) |

- Completar una cita que otorga sello exige además `stamp:create` (se valida dentro de `addStampTx`).
- `getDashboardStats` hoy usa `card:read`; los KPIs de citas usan `appointment:read`, los de campañas `report:read`.
- Opcional (§9-D8): EMPLOYEE vinculado a un `Professional` ve solo su agenda por defecto (filtro de UI, no de seguridad).
- Actualizar `tests/unit/rbac.test.ts` con la matriz nueva.

---

## 4. Servicios, Server Actions y rutas UI

### 4.1 Módulos (`src/server/modules/…`)

| Módulo | Archivos | Funciones (firma `actor, businessId, input, ctx`) |
|---|---|---|
| `scheduling/` | `domain.ts`, `schemas.ts`, `service.ts` | `listProfessionals`, `upsertProfessional`, `setWeeklySchedule` (reemplaza filas del profesional en una tx), `addTimeOff`, `removeTimeOff`, `listCatalogServices`, `upsertCatalogService`, `archiveCatalogService`, `getAvailability(actor, businessId, {professionalId?, serviceId, date})` |
| `appointments/` | `domain.ts`, `schemas.ts`, `service.ts` | `createAppointment`, `rescheduleAppointment`, `confirmAppointment`, `cancelAppointment`, `markNoShow`, `completeAppointment`, `retryAppointmentStamp`, `listAppointments({date, professionalId, status})`, `getAppointment`, `getAppointmentStats` |
| `promotions/` | `domain.ts`, `schemas.ts`, `service.ts` | `listPromotions`, `createPromotion`, `updatePromotion`, `setPromotionStatus`, `activePromotionsAt(tx, now)` |
| `messaging/` | `phone.ts`, `templates.ts`, `wa-link.ts`, `caps.ts`, `consent-domain.ts` (puros); `consent.ts`, `segments.ts`, `campaigns.ts` (servicios); `providers/types.ts` | `recordConsent`, `withdrawConsent`, `currentConsents`, `previewSegment`, `saveSegment`, `saveTemplate`, `createCampaign`, `prepareCampaign`, `markMessageOpened`, `confirmMessageSent`, `skipMessage`, `getCampaignStats` |

Funciones puras (unit tests en `tests/unit/`):
- `appointments/domain.ts`: `APPOINTMENT_TRANSITIONS`, `assertTransition(from, to)`, `computeEndsAt(startsAt, minutes)`,
  `canComplete(appt, now)` (no antes de `startsAt - tolerancia`), `canMarkNoShow(appt, now)` (solo después de `startsAt`).
  Transiciones: `PENDING→CONFIRMED|CANCELLED|COMPLETED|NO_SHOW`, `CONFIRMED→COMPLETED|CANCELLED|NO_SHOW`;
  `COMPLETED`, `CANCELLED`, `NO_SHOW` son terminales (revertir un COMPLETED dejaría un sello huérfano; se corrige con `adjustStamps`).
- `scheduling/domain.ts`: `localMinuteToUtc(dateISO, minute, tz)` y `utcToLocalParts(instant, tz)` con `Intl.DateTimeFormat`
  (sin dependencias nuevas), `freeSlots({schedules, timeOff, busy, durationMinutes, stepMinutes, day, tz, now})`.
- `messaging/phone.ts`: `normalizePhone(raw, defaultCountry = "CR")` → `{ ok: true, e164 } | { ok: false, reason }`.
  CR: 8 dígitos nacionales, prefijo `+506`; acepta `8888-8888`, `506 8888 8888`, `+506…`, `00506…`; marca fijos (inicio `2`) como
  "posiblemente sin WhatsApp". Rangos móviles exactos: **verificar con el plan de numeración de SUTEL** antes de bloquear.
- `messaging/templates.ts`: `extractVariables(body)`, `validateTemplate(body, ALLOWED_VARS)` (variables desconocidas, llaves
  desbalanceadas, longitud ≤ 1000), `renderTemplate(body, vars)` (falla si falta una variable; nunca envía `{{x}}` literal).
  Variables: `nombre`, `negocio`, `promocion`, `beneficio`, `vigencia`, `sellos_faltantes`, `recompensa`, `servicio`, `fecha_cita`, `hora_cita`.
- `messaging/wa-link.ts`: `waMeLink(e164, text)` → `https://wa.me/50688888888?text=<encodeURIComponent>`; rechaza URLs > ~2000 caracteres.
- `messaging/caps.ts`: `contactDecision({history, caps, now, campaignPromotionId})` → `OK | CAP_WEEK | MIN_GAP | DUPLICATE_PROMOTION`.
- `messaging/consent-domain.ts`: `currentConsent(records, channel)` (última fila gana; sin filas = no consentido).

### 4.2 Reglas de servicio clave

- **Activación**: helper `assertAppointmentsEnabled(tx, businessId)` → `errors.precondition("La agenda no está habilitada…")`.
- **createAppointment**: `assertPermission("appointment:manage")` → `parseInput` → `withTenant`: cargar servicio activo
  (snapshot nombre/duración/precio), profesional activo, validar dentro de horario y fuera de días libres (`freeSlots` o
  verificación directa), `INSERT`. El solape lo garantiza la **exclusion constraint**: capturar `23P01` →
  `errors.conflict("Ese horario ya está ocupado para este barbero.")`. Añadir `isExclusionViolation(err, constraint)` en
  `src/server/lib/db-errors.ts` (comprobar en la prueba cómo lo expone `@prisma/adapter-pg`: `code`, `meta.driverAdapterError` o mensaje).
  Idempotencia de creación: `clientRequestId` opcional (`@@unique([businessId, clientRequestId])`) para el doble clic.
- **rescheduleAppointment**: `SELECT … FOR UPDATE` de la cita, `assertTransition`, `UPDATE starts_at/ends_at` (la constraint vuelve a validar).
- **Walk-in**: `source = WALK_IN`, `profileId` opcional; si no hay perfil, `guestName` + `guestPhoneE164`. Sin perfil ⇒ sin sello (§5).
- **Anonimización**: extender `anonymizeCustomer` (misma tx): `WITHDRAWN` en todos los canales con `PRIVACY_REQUEST`,
  `phone_e164 = NULL`, citas futuras → `CANCELLED` (motivo "privacidad"), `notes = NULL` en sus citas, `outbound_messages`
  del perfil → `rendered_body = '[eliminado]'`, `phone_e164` no puede ser NULL ⇒ reemplazar por un marcador válido o hacer la
  columna nullable (decisión menor; recomendado nullable + CHECK solo cuando no es NULL).
- **Exportación** (`clientes/[profileId]/exportar/route.ts`): incluir citas, consentimientos y mensajes.
- Todas las mutaciones: `audit(...)` con acciones `appointment.created|rescheduled|confirmed|cancelled|no_show|completed`,
  `promotion.*`, `campaign.prepared`, `message.confirmed_sent`, `consent.granted|withdrawn` (metadata sin teléfono ni texto).
- Consultas dentro de `withTenant` **en serie** (o con `include` + `relationJoins`); añadir las funciones nuevas a
  `tests/integration/pg-concurrency.test.ts`.

### 4.3 Server Actions y rutas

Acciones nuevas en archivos separados para no inflar `src/app/panel/[slug]/actions.ts`:
`src/app/panel/[slug]/agenda/actions.ts`, `.../promociones/actions.ts`, `.../campanas/actions.ts`, todas con el mismo
`scope(slug)` (extraerlo a `src/server/web/scope.ts`) y `runAction`.

| Ruta | Contenido | Permiso |
|---|---|---|
| `/panel/[slug]/agenda` | Vista del día (lista móvil por hora; columnas por profesional en escritorio), filtros, KPIs del día | `appointment:read` |
| `/panel/[slug]/agenda/nueva` | Cliente (buscar perfil o walk-in), servicio, profesional, hueco libre | `appointment:manage` |
| `/panel/[slug]/agenda/[appointmentId]` | Detalle, transiciones (`ConfirmAction`), resultado del sello y "Reintentar sello" | `appointment:read` |
| `/panel/[slug]/servicios` | Catálogo | `schedule:manage` |
| `/panel/[slug]/barberos` (+ `/[id]`) | Profesionales, horario semanal, días libres, vínculo con miembro del equipo | `schedule:manage` |
| `/panel/[slug]/promociones` (+ `/nueva`, `/[id]`) | CRUD y estado | `promotion:manage` |
| `/panel/[slug]/campanas` (+ `/nueva`, `/[id]`) | Segmento + plantilla + vista previa; en `/[id]`: lista de destinatarios con "Abrir WhatsApp" y "Marcar enviado"/"Omitir" | `campaign:manage` / `campaign:send` |
| `/panel/[slug]/clientes/[profileId]` | + teléfono normalizado, consentimientos (historial), citas | existentes + `consent:manage` |
| `/panel/[slug]/configuracion` | + "Agenda" (habilitar, paso, programa del sello), "Mensajería" (límites) | `business:update` |

- `layout.tsx` necesita `appointmentsEnabled`: `requireBusiness` no lo trae; añadir una lectura ligera
  `getBusinessFeatures(businessId)` (cacheada con `cache()` de React) y condicionar ítems `agenda`, `servicios`, `barberos`.
  En móvil, para barberías, "Agenda" sustituye a "QR" en la barra inferior.
- Botón "Abrir WhatsApp": `<a href={waLink} target="_blank" rel="noopener">` + llamada a `markMessageOpenedAction`; la
  confirmación ("Ya lo envié") es una acción explícita separada. Solo props serializables al Client Component.
- Textos nuevos en `src/i18n/es.ts`: `nav.agenda|services|barbers|promotions|campaigns`, `enums.appointmentStatus`,
  `enums.promotionType|promotionStatus|campaignStatus|messageStatus|consentSource|stampOutcome`, y mensajes de denegación.
  Etiqueta de "profesional" por categoría (`Barbero` para BARBERSHOP, `Estilista` para BEAUTY_SALON, `Profesional` resto).

---

## 5. Integración con fidelización

**Regla**: un solo sistema de puntos. La cita completada usa el mismo libro mayor `stamp_transactions` vía el código de `addStamp`.

1. **Refactor sin cambio de comportamiento** en `src/server/modules/loyalty/service.ts`:
   ```ts
   export type StampAttempt = { ok: true; result: StampResult } | { ok: false; denial: StampDenial };
   /** Núcleo de addStamp sobre una tx existente. NO valida permiso ni abre transacción. */
   export async function addStampTx(tx: Tx, actor: StaffActor, businessId: string,
     input: { cardId: string; idempotencyKey: string; reason?: string }, ctx: RequestContext,
     opts: { onDenial: "throw" | "return" } = { onDenial: "throw" }): Promise<StampAttempt>
   ```
   `addStamp` queda como: `assertPermission("stamp:create")` → `parseInput` → `enforceRateLimit` → `withTenant(tx => addStampTx(..., {onDenial:"throw"}))`.
   Las pruebas existentes de `tests/integration/loyalty.test.ts` deben pasar sin cambios.
2. **completeAppointment** (`appointments/service.ts`), en **una sola** `withTenant`:
   1. `assertPermission(actor, "appointment:manage", businessId)`; si habrá sello, también `stamp:create`.
   2. `SELECT … FROM appointments WHERE id = $1 AND business_id = $2 FOR UPDATE` (orden de bloqueo fijo: **cita → tarjeta**;
      `addStamp` solo bloquea la tarjeta, así que no hay ciclo de bloqueos).
   3. Si ya está `COMPLETED` ⇒ devolver el estado guardado (`replayed`). `assertTransition(status, "COMPLETED")`.
   4. `UPDATE status='COMPLETED', completed_at=now(), completed_by_id, version+1`.
   5. Resolver tarjeta: `profileId` null ⇒ `NO_PROFILE`. Programa = `settings.appointmentProgramId` ?? el único programa ACTIVE
      (si hay varios y no está configurado ⇒ `NOT_APPLICABLE` y aviso en UI). Tarjeta ACTIVE del perfil en ese programa;
      si no existe ⇒ `NO_CARD` (o emitir con `issueCardTx` respetando `maxCards`, decisión §9-D6).
   6. `addStampTx(tx, actor, businessId, { cardId, idempotencyKey: \`appt_${appointment.id.replace(/-/g, "")}\` }, ctx, { onDenial: "return" })`.
      Clave: `appt_` + 32 hex = 37 caracteres, cumple `^[A-Za-z0-9_-]{16,80}$`; es determinista, así que
      `@@unique([businessId, idempotencyKey])` garantiza **un sello por cita para siempre**, incluso con dos clics o dos dispositivos.
   7. Guardar `stampOutcome` (`GRANTED`/`REPLAYED`/`DENIED` + `stampDenial`) y `stampTransactionId`.
   8. `enqueueWalletSync` ya lo hace `addStampTx` en la misma tx (motivo `stamp_added` o `reward_unlocked`). No llamar dos veces.
   9. `audit(tx, actor, { action: "appointment.completed", metadata: { stampOutcome, transactionId } })`; `addStampTx` ya audita `stamp.added`
      (añadir `metadata.appointmentId` vía `input.reason` o un campo `source`).
3. **Denegaciones**: la cita se completa igual. `REWARD_PENDING` ⇒ la UI ofrece "Canjear recompensa" y luego
   `retryAppointmentStamp`, que repite el paso 6 con **la misma clave** (idempotente). `COOLDOWN`/`DAILY_LIMIT` ⇒ se informa
   (p. ej. el cliente ya fue sellado en caja por la misma visita: es el comportamiento correcto, evita doble sello).
4. `NO_SHOW` y `CANCELLED` nunca sellan. `rewards`/canje no cambian.
5. **Doble sello caja + cita**: si el empleado escanea el QR *y* completa la cita, el cooldown (`stampCooldownSeconds`, 60 s por
   defecto) solo cubre sellos casi simultáneos. Recomendación: en barberías, sellar **solo** por cita; la pantalla de escaneo muestra
   "Este cliente tiene una cita hoy: complétala desde la agenda" (§9-D6).

---

## 6. Diseño WhatsApp

### 6.1 Fase 1 — Envío manual asistido (se implementa)

- `prepareCampaign`: en una `withTenant`, calcula el segmento (SQL), excluye perfiles anonimizados, sin `phone_e164`, sin
  consentimiento **WHATSAPP** vigente, o bloqueados por `contactDecision` (cap semanal, separación mínima, misma promoción ya
  enviada en 30 días). Renderiza la plantilla por destinatario y hace `INSERT … ON CONFLICT (campaign_id, profile_id) DO NOTHING`
  (dedup ante doble clic). Guarda `segmentSnapshot` con conteos por motivo de exclusión. `enforceRateLimit("campaign:prepare:<user>", 10, 3600)`.
  Límite de destinatarios por campaña manual (p. ej. 200) — enviar a mano cientos de mensajes no es realista ni seguro.
- Estados: `PREPARED` → `OPENED` (abrió wa.me; registro informativo) → `CONFIRMED_SENT` (el usuario declara que lo envió) | `SKIPPED`.
  **No hay acuse real**: SelloClub no puede saber si se envió/entregó. Los KPIs deben decir "confirmados por el equipo".
- Al confirmar se vuelve a verificar el consentimiento (pudo retirarse entre preparar y enviar).
- Riesgo operativo: envíos masivos desde la app WhatsApp/WhatsApp Business del celular pueden provocar bloqueos de la cuenta
  por reportes de spam. Mitigar con caps bajos, solo clientes con consentimiento y textos personales.
- Baja: el cliente responde "BAJA" por WhatsApp; el equipo la registra con `withdrawConsent` (`consent:manage`). Toda plantilla
  de marketing incluye "Responde BAJA para no recibir más mensajes".
- Consentimiento: el formulario de alta (`join-form.tsx`) debe pasar a una casilla **específica** "Acepto recibir promociones de
  {negocio} por WhatsApp" que crea `GRANTED/WHATSAPP/JOIN_FORM` con `evidence = termsVersion + texto mostrado`. Ley 8968 de
  Costa Rica (consentimiento informado, expreso; PRODHAB) — **revisión legal pendiente**, igual que `/legal/*`.

### 6.2 Fase 2 — WhatsApp Cloud API (solo diseño)

> ⚠️ Todo lo de esta subsección proviene de mi conocimiento de la plataforma de Meta y **debe verificarse** en
> developers.facebook.com/docs/whatsapp antes de implementar. Meta cambia precios y límites con frecuencia.

**Requisitos oficiales (a verificar)**
- Meta Business portfolio verificado, cuenta de WhatsApp Business (WABA), número dedicado no registrado en la app,
  nombre visible aprobado, app de Meta con producto WhatsApp. On-Premises API fue retirada; solo Cloud API.
- Para multi-tenant: SelloClub como **Tech Provider** con *Embedded Signup* (cada negocio conecta su propia WABA y paga a Meta)
  vs. un único WABA de plataforma (todo sale con el número de SelloClub; no recomendable por marca y responsabilidad).
- Opt-in previo obligatorio por política de WhatsApp Business, y respetar bajas.

**Plantillas**
- Fuera de la ventana de servicio de 24 h (desde el último mensaje del cliente) solo se pueden enviar **plantillas aprobadas**.
- Categorías: MARKETING, UTILITY, AUTHENTICATION. Meta puede recategorizar; plantillas con mala calidad se pausan/deshabilitan.
- Parámetros posicionales `{{1}}` (también existen parámetros con nombre en versiones recientes, a verificar); ejemplos de muestra
  obligatorios; cuerpo ≤ 1024 caracteres. Mapeo: nuestras variables con nombre → parámetros en `MessageTemplate.externalName`.
- Estados de plantilla: PENDING, APPROVED, REJECTED, PAUSED, DISABLED (webhook `message_template_status_update`).

**Precios (a verificar)**
- Históricamente: cobro **por conversación** de 24 h según categoría y país del destinatario.
- Desde el **1 de julio de 2025** Meta pasó a cobro **por mensaje de plantilla entregado** (por categoría y país); las respuestas de
  servicio dentro de la ventana son gratis y las plantillas UTILITY dentro de la ventana abierta también. Costa Rica entra en la
  tarifa regional de Latinoamérica ("Rest of Latin America"); el valor concreto en USD hay que tomarlo de la tabla vigente.
- Impacto: cada mensaje de campaña MARKETING tiene costo directo ⇒ el modelo de planes (`Plan`) debería incluir cupos o
  repercutir el costo; decisión §9-D9.

**Límites (a verificar)**
- *Messaging limits*: destinatarios únicos iniciados por el negocio en 24 h, por escalones (≈250 sin verificar → 1K → 10K → 100K → ilimitado),
  suben con volumen y calidad; Meta anunció que pasan a medirse a nivel de business portfolio.
- Throughput por número ≈80 mensajes/s (ampliable). Límite por par emisor-destinatario (error 131056).
- Tope de mensajes de marketing por usuario impuesto por Meta (error 131049): no reintentar inmediatamente.

**Envío**: `POST https://graph.facebook.com/<versión>/<PHONE_NUMBER_ID>/messages` con `Authorization: Bearer <token>`,
`{messaging_product:"whatsapp", to, type:"template", template:{name, language:{code:"es"}, components:[…]}}`. Respuesta con `messages[0].id` (wamid).

**Webhooks**
- `GET /api/webhooks/whatsapp`: verificación (`hub.mode=subscribe`, `hub.verify_token`, devolver `hub.challenge`).
- `POST /api/webhooks/whatsapp`: validar `X-Hub-Signature-256` (HMAC-SHA256 del **cuerpo crudo** con el App Secret, `safeEqual`
  de `src/server/auth/crypto.ts`); responder 200 rápido; procesar en `withPlatform` resolviendo el negocio por `phone_number_id`
  (tabla `whatsapp_accounts`, índice único) y luego `switchToTenant`.
- `statuses[]`: `sent`, `delivered`, `read`, `failed` (con `errors[]`). Actualización **monótona** por `providerMessageId`
  (`QUEUED < SENT < DELIVERED < READ`; `FAILED` terminal); eventos repetidos o desordenados son idempotentes.
- `messages[]` entrantes: texto "BAJA/STOP/ALTO" ⇒ `ConsentRecord WITHDRAWN/WHATSAPP/WHATSAPP_REPLY` (evidence = wamid). Abre la ventana de 24 h.

**Errores a mapear (a verificar)**: 131026 (no entregable), 131047 (fuera de ventana de 24 h), 131049 (límite de marketing por usuario,
no reintentar pronto), 131056 (par emisor-destinatario), 130429 (throughput), 132000/132001 (parámetros/plantilla inexistente),
368/131031 (políticas/cuenta bloqueada), 190 (token inválido ⇒ desactivar la cuenta y avisar). Reintentables: 130429, 131056, 5xx;
el resto permanentes (`DEAD`).

**Arquitectura**
```ts
// src/server/modules/messaging/providers/types.ts
export interface MessagingProvider {
  readonly kind: "MANUAL" | "WHATSAPP_CLOUD";
  send(msg: { to: string; template: { name: string; language: string; params: string[] } }): Promise<{ providerMessageId: string }>;
}
export class RetryableMessagingError extends Error {}
```
- **Outbox**: `outbound_messages` ya es la fila de negocio; se añade `message_dispatch_events` (o columnas `attempts`,
  `next_attempt_at`, `locked_until` en `outbound_messages`) con el mismo algoritmo que `processWalletSyncBatch`
  (`UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`, `backoffMs`, `DEAD` tras N intentos). Se encola en la misma
  transacción que `prepareCampaign`. Lote nuevo `processMessageOutboxBatch` en `scripts/worker.ts` y en el endpoint de cron.
- Throttling por negocio (respetar tier) con `rate_limit_buckets` (`enforceRateLimit("wa:<phoneNumberId>", …)`).
- **Credenciales**: tabla `whatsapp_accounts` (`business_id` único, `waba_id`, `phone_number_id` único global, `display_phone`,
  `status`, `access_token_ciphertext`, `token_key_id`, `connected_at`), con RLS. Token cifrado con AES-256-GCM y clave en env
  `MESSAGING_ENCRYPTION_KEY` (rotación por `token_key_id`); `META_APP_SECRET` y `WHATSAPP_VERIFY_TOKEN` en env de plataforma
  (añadir a `src/server/env.ts` como opcionales y a `integrationStatus()`); nunca en logs (ampliar redacción de `src/server/lib/logger.ts`).
  Sin credenciales ⇒ `errors.notConfigured("WhatsApp")` y la UI solo ofrece el modo manual (mismo criterio que wallets).
- Igual que wallets: **no afirmar que funciona sin probar contra Meta real** (número de prueba de Meta + webhook público).

---

## 7. Riesgos y dependencias

| Riesgo | Impacto | Mitigación |
|---|---|---|
| `btree_gist` no disponible / sin permiso en el Postgres de producción | La migración falla | Verificado en embebido; CI usa `postgres:18`. En RDS/Cloud SQL/Neon/Supabase suele estar permitido, pero confirmarlo antes. Plan B: sin EXCLUDE, bloqueo por profesional (`SELECT … FROM professionals WHERE id=$1 FOR UPDATE`) + verificación de solape en la tx; probado con concurrencia. |
| Prisma no modela `EXCLUDE`/`tstzrange` | Deriva silenciosa si alguien recrea la tabla | Vive en SQL a mano (como los CHECK actuales); prueba de integración que verifica que el solape falla. |
| Mapeo del error 23P01 vía `@prisma/adapter-pg` | Error 500 en vez de 409 | `isExclusionViolation` + prueba dedicada. |
| Zonas horarias (horario local vs instantes UTC) | Huecos corridos una hora en zonas con horario de verano | Funciones puras con `Intl` y pruebas con `America/Costa_Rica` y `America/New_York` (DST). CR no tiene horario de verano. |
| Doble sello (caja + cita) | Inflación de sellos | Clave determinista por cita + recomendación operativa + aviso en escaneo. |
| Walk-ins sin correo | No acumulan sellos | Campos guest en la cita; vincular a perfil cuando el cliente se registre (QR). §9-D3. |
| Consentimiento heredado ambiguo | Riesgo legal/políticas de Meta | No se usa `marketingOptIn` heredado para WhatsApp (§9-D5). Revisión legal (Ley 8968). |
| Bloqueo de la cuenta WhatsApp del negocio en modo manual | Pierde su canal principal | Caps, tope por campaña, solo consentidos, opción de baja visible. |
| Calidad de teléfonos (texto libre) | Segmentos vacíos o números erróneos | `phone_e164` + normalización + backfill best-effort; edición en ficha del cliente. |
| Costos de Cloud API por mensaje | Margen del SaaS | Diseño con cupos por plan; no implementar hasta decidir. |
| Varias programas activos | Sello en el programa equivocado | `appointmentProgramId` explícito. |
| Crecimiento de `outbound_messages`/`audit_logs` | Almacenamiento | Retención (ya pendiente en PROGRESS.md para auditoría). |
| Vitest en Windows (`reading 'config'`) | Falsos fallos tras `prisma generate` | Esperar y reejecutar (CLAUDE.md). |

Dependencias externas: decisión del PO sobre reglas de agenda (tolerancias, reserva pública), revisión legal de consentimiento,
y para Cloud API: verificación de negocio en Meta, App Review/Tech Provider, número dedicado, dominio HTTPS fijo para el webhook.

---

## 8. Plan de incrementos técnicos

Cada incremento = una rama y un PR (CLAUDE.md), con `npm test`, `npm run lint`, `npm run typecheck` en verde y PROGRESS.md actualizado.

| # | Incremento | Pruebas obligatorias |
|---|---|---|
| 0 | **Refactor `addStampTx`** + `isExclusionViolation` (sin cambio funcional) | `loyalty.test.ts` sin cambios en verde; nueva prueba: `addStampTx` dentro de una tx con `onDenial:"return"` devuelve la denegación sin lanzar; unit de `isExclusionViolation`. |
| 1 | **Esquema de agenda**: enums, `professionals`, horarios, días libres, `catalog_services`, `appointments`, ajustes, `@@unique([id,businessId])` en memberships/stamp_transactions, migración SQL (btree_gist, CHECKs, EXCLUDE, RLS) | `db-security`: RLS por tabla nueva (otro tenant no ve ni escribe), CHECKs rechazan valores inválidos, EXCLUDE rechaza solape y acepta contiguo/cancelado, FK compuesta impide cita con profesional de otro negocio. |
| 2 | **Dominio de tiempo y disponibilidad** (`scheduling/domain.ts`) | Unit: conversión local↔UTC (CR y NY con DST), turnos partidos, días libres, huecos con paso 15 min, "no ofrecer pasado". |
| 3 | **Servicios de catálogo y profesionales** + RBAC + UI (`/servicios`, `/barberos`) + flag `appointmentsEnabled` en layout | Integración: CRUD, EMPLOYEE recibe FORBIDDEN, otro tenant NOT_FOUND, horario solapado rechazado, `rbac.test.ts` actualizado, `pg-concurrency`. |
| 4 | **Citas núcleo**: crear, reprogramar, confirmar, cancelar, no-show; `appointments/domain.ts` | Unit: matriz de transiciones. Integración: 5 reservas concurrentes al mismo hueco ⇒ 1 éxito + 4 CONFLICT; reprogramar a hueco ocupado ⇒ CONFLICT; fuera de horario/día libre ⇒ VALIDATION; cancelar libera el hueco; snapshot de precio no cambia al editar el servicio; auditoría escrita. |
| 5 | **Completar cita → sello** (`completeAppointment`, `retryAppointmentStamp`) | Integración: completar otorga exactamente 1 sello; 2 completados concurrentes ⇒ 1 sello (`REPLAYED`); clave `appt_<hex>` presente en `stamp_transactions`; cooldown ⇒ cita COMPLETED con `DENIED`; recompensa pendiente ⇒ canjear y reintentar ⇒ sello; NO_SHOW/walk-in sin perfil ⇒ sin sello; con `wallet_passes` se crea `wallet_sync_events` en la misma tx (rollback ⇒ sin evento). |
| 6 | **UI de agenda + KPIs** (`getAppointmentStats`: citas del día por estado, ocupación = min reservados/min disponibles, tasa de no-show 30 d, ingresos estimados por snapshot, top servicios, por profesional) | Integración con datos sembrados y valores exactos; zona horaria del negocio en los cortes diarios; `pg-concurrency`. E2E opcional: crear y completar una cita. |
| 7 | **Teléfono E.164** (`phone_e164`, `normalizePhone`, formulario de alta y ficha del cliente, script de backfill) | Unit: formatos CR válidos/ inválidos/ fijos; integración: alta guarda `phone_e164`; backfill idempotente. |
| 8 | **Ledger de consentimiento** + casilla WhatsApp en alta + retiro en ficha + anonimización extendida + backfill GENERAL | Unit `currentConsent`; integración: UPDATE sobre `consent_records` falla (trigger), anonimizar ⇒ WITHDRAWN y citas futuras canceladas, otro tenant no ve registros, `marketingOptIn` sincronizado. |
| 9 | **Promociones** CRUD + estado + `activePromotionsAt` | Unit de vigencia; integración de CHECKs por tipo, RBAC, aislamiento. |
| 10 | **Plantillas y segmentos**: render/validación (puro), reglas Zod, `previewSegment` en SQL (visitas en ventana, inactividad N días, cerca de recompensa = `stampsRequired - stampCount ≤ N` en tarjetas ACTIVE, último servicio) | Unit exhaustivo de plantillas; integración con fixtures: cada regla incluye/excluye lo correcto; siempre excluye sin consentimiento, anonimizados y sin teléfono. |
| 11 | **Campañas con envío asistido** (preparar, wa.me, abrir, confirmar, omitir, caps, dedup, auditoría, límite por campaña) | Unit `contactDecision` y `waMeLink`; integración: doble "preparar" concurrente ⇒ sin duplicados; cap semanal y separación mínima excluyen; retiro entre preparar y confirmar ⇒ rechazo; `campaign:send` requerido. |
| 12 | **KPIs de campañas** (preparados, confirmados, visitas atribuidas en 7/14 días tras confirmación — "aproximado") | Integración con fechas controladas. |
| 13 | **Cloud API** (solo si se aprueba): `whatsapp_accounts`, cifrado, proveedor, outbox, webhook | Unit: firma HMAC, mapeo de errores, monotonicidad de estados; integración con adaptador simulado (como `WalletAdapters`); verificación manual contra Meta real antes de anunciarlo. |

Orden sugerido: 0→5 entrega valor a barberías con fidelización integrada; 7→11 habilita promociones; 13 queda condicionado a §9-D9/D10.

---

## 9. Decisiones que requieren aprobación

| ID | Decisión | Alternativas | Recomendación |
|---|---|---|---|
| D1 | Activación de la agenda | (a) solo `category = BARBERSHOP`; (b) flag `appointmentsEnabled`; (c) ambos | **(b)** con backfill `true` para BARBERSHOP existentes y default `true` al crear/cambiar a BARBERSHOP. Permite salones de belleza sin acoplar a la categoría. |
| D2 | Anti doble reserva | (a) EXCLUDE con `btree_gist`; (b) bloqueo por profesional + verificación | **(a)**: garantía en BD, verificada con el rol de la app. Requiere confirmar la extensión en el proveedor de producción; (b) como plan B. |
| D3 | Walk-ins sin correo | (a) `guest_name/guest_phone` en la cita, sin sellos hasta que se registre; (b) `CustomerBusinessProfile.customerId` nullable (perfil local por teléfono) con fusión posterior; (c) ⚠️ `Customer.email` nullable + teléfono global | **(a)** para el MVP (aditivo). (b) si el PO exige sellos para walk-ins: es ⚠️ cambio de invariante (nullable) que afecta `joinProgram`, la política RLS de `customers` y la fusión de perfiles. (c) no recomendada: rompe el login por enlace mágico. |
| D4 | Registro de visitas | (a) tabla `visits`; (b) vista `customer_visits` (citas COMPLETED ∪ sellos no ligados a cita) | **(b)**: sin duplicar el libro mayor. |
| D5 | Consentimiento heredado | (a) tratar `marketingOptIn=true` como consentimiento WhatsApp; (b) migrarlo como `GENERAL` y pedir consentimiento WhatsApp nuevo | **(b)**: el texto aceptado no mencionaba WhatsApp. Reduce audiencia inicial; validar con asesoría legal. |
| D6 | Sello por cita | (a) automático al completar en `appointmentProgramId`; (b) además emitir tarjeta si no existe; (c) manual | **(a)**; (b) opcional configurable. Recomendar a barberías no sellar en caja además de la cita. |
| D7 | Quién envía campañas | OWNER/MANAGER vs. también EMPLOYEE | OWNER/MANAGER (marketing = riesgo de marca/legal). |
| D8 | Visibilidad de agenda para EMPLOYEE | Toda la agenda vs. solo la suya | Toda (barberías pequeñas), con filtro por defecto "mi agenda" si está vinculado. |
| D9 | Cloud API: modelo de negocio | (a) cada negocio conecta su WABA (Tech Provider + Embedded Signup, paga a Meta); (b) WABA de plataforma; (c) no hacer | **(a)** cuando haya demanda; implica verificación de Meta y App Review. Hasta entonces, solo manual. Definir cupos por `Plan`. |
| D10 | Almacenamiento de tokens | (a) cifrado en BD con clave en env; (b) gestor de secretos externo | **(a)** (sin infraestructura nueva), con `token_key_id` para rotar. |
| D11 | Nombre genérico del recurso | `Barber` vs. `Professional` | `Professional` en el modelo; etiqueta por categoría en `es.ts`. |
| D12 | Límites por defecto de marketing | 2 por 7 días y 48 h entre mensajes; tope 200 por campaña manual | Aprobar valores con el PO. |

Ninguna de las decisiones implica cambios destructivos salvo las marcadas ⚠️ (D3-b, D3-c), que no se recomiendan para el MVP.

### Diferencias de INC-04 respecto del diseño

- **Visitas = vista, no tabla `Visit`** (decisión aprobada). `customer_visits` (`security_invoker = true`, así RLS `FORCE` se aplica
  con el rol que consulta) une citas COMPLETED con perfil y sin asistencia anulada (`source = 'APPOINTMENT'`, con `appointment_id`
  y `professional_id`) y sellos `STAMP` sin cita (`source = 'STAMP'`). Los invitados no tienen perfil y no aparecen. Gancho para
  INC-05: los sellos con clave `appt_<id>` se excluyen para no contar dos veces la misma visita. Hasta INC-05, si se sella con el QR
  en la misma visita de una cita atendida, cuenta como dos visitas.
- **Estados**: matriz del PO completa. Completar desde inicio − 30 min hasta el fin del día local del inicio; "No asistió" desde
  inicio + 15 min; NO_SHOW → COMPLETED solo el mismo día local. COMPLETED y CANCELLED son finales. CIT-RN-15 sí permite corregir
  una asistencia: `voidAttendance` (permiso nuevo `attendance:void`, OWNER y MANAGER, dentro de 24 h) **no cambia el estado**:
  marca `attendance_voided_at`, deja un evento y la visita deja de contar. No libera el horario.
- **Columnas** en `appointments`: `completed_at`, `completed_by_id`, `no_show_at` (se conserva si después se completa),
  `is_walk_in`, `attendance_voided_at`, `attendance_voided_by_id`, `attendance_void_reason`, con CHECKs de coherencia.
- **Historial**: `appointment_events` (CREATED, UPDATED, RESCHEDULED con horario/barbero anterior y nuevo, CONFIRMED, CANCELLED con
  motivo, COMPLETED, NO_SHOW, WALK_IN, ATTENDANCE_VOIDED), con actor copiado (id + nombre, sin FK). RLS `FORCE` y trigger que
  rechaza UPDATE y DELETE, salvo el borrado en cascada al purgar el negocio. Sin backfill: las citas de INC-03 no tienen evento
  "Creada" (la auditoría sí lo tiene).
- **Horario ocupado (N-6)**: `SLOT_BLOCKING_STATUSES` = PENDING, CONFIRMED, COMPLETED y NO_SHOW. La EXCLUDE sigue cubriendo solo
  PENDING/CONFIRMED; el resto lo garantiza el servicio, que ahora bloquea la fila del barbero (`FOR UPDATE`) al crear, reprogramar y
  registrar llegadas. NO_SHOW no libera el horario solo (decisión del PO); para usarlo, se registra una llegada sin cita.
- **Llegada sin cita**: cita COMPLETED con `is_walk_in` que empieza ahora (redondeado hacia abajo a 5 min). Exige barbero y
  servicio activos, pero no horario, rejilla, ventana ni hueco: puede solaparse con otra cita. Cliente opcional; sin datos se guarda
  como invitado "Cliente sin cita". No admite hora pasada (CIT-RN-17 permite hasta 7 días atrás: pendiente).
- **Pantalla desactualizada (N-5)**: confirmar, cancelar, completar y "No asistió" reciben `expectedStatus` y `expectedStartsAt`. Si no
  coinciden → CONFLICT "La cita cambió, recarga la agenda.". Repetir la misma acción sigue siendo idempotente. Omitidos (llamadas
  internas) no se comprueban; la UI siempre los envía.
- **Cita rápida**: servicio y barbero como fichas, "Ya confirmó" marcada por defecto (crea CONFIRMED), botón fijo al pie en el
  celular, fecha de hoy por defecto. Con un servicio y cliente conocido: Nueva cita → hora → buscar y elegir cliente → Agendar.
- Sello al completar: **no** se toca la fidelización. `afterAttendanceRecorded` (en `attendance-hooks.ts`) se llama dentro de la
  transacción al completar y al registrar una llegada; hoy no hace nada.

### Diferencias de INC-05 respecto del diseño (§5)

- **Gancho, no `completeAppointment` propio**: el sello corre en `afterAttendanceRecorded(tx, actor, appointment, ctx)` dentro de la
  transacción de completar y de la llegada sin cita (la cita ya está bloqueada). Un segundo "Completar" concurrente ve la cita
  COMPLETED y devuelve su estado (sin segundo intento); "Dar sello" concurrente devuelve `replayed: true`.
- **Resultado en la cita**: `stamp_status` NONE / GRANTED / DENIED / NOT_APPLICABLE (en vez de `stampOutcome` con REPLAYED),
  `stamp_denial_reason` (código: negación del programa o NO_PROGRAM, PROGRAM_AMBIGUOUS, NO_CARD, MAX_CARDS, GUEST, CUSTOMER_DELETED),
  `stamp_transaction_id` (sin FK) y `stamp_attempted_at`. "Dar sello" (`stampAppointment`) busca primero la clave en el libro mayor:
  si existe, no vuelve a sellar aunque la tarjeta haya cambiado (NEW_CARD tras canjear).
- **Permisos**: AUTO sella solo si el actor tiene `stamp:create` (si no, queda como oferta). `stampAppointment` exige `stamp:create`
  y `appointment:read`. La configuración exige `business:update` (OWNER, MANAGER; también el super admin, como el resto de la
  configuración del negocio).
- **Orden de bloqueo**: cita → programa (solo al emitir tarjeta, igual que el alta pública para `maxCards`) → tarjeta. La caja
  solo bloquea la tarjeta, así que no hay ciclos.
- **Doble sello caja + cita**: no se bloquea. La pantalla de escaneo muestra un aviso si el cliente ya recibió hoy el sello de una
  cita (`hasAppointmentStampToday`). El enfriamiento y el máximo diario siguen aplicando a ambos caminos.
- **B-1 (revisión PO)**: el sello solo se da el día local del negocio en que empezó la cita (`isAppointmentStampDay`, puro).
  "Dar sello" o un reintento otro día → PRECONDITION_FAILED; AUTO fuera del día → NOT_APPLICABLE con `OUT_OF_DAY`.
- **Visitas**: `customer_visits` usa `starts_at` para las citas; `customer_visit_days` agrupa por fecha local del negocio. Las
  asistencias anuladas no cuentan, aunque su sello `appt_` siga en la tarjeta (se corrige con el ajuste manual).

### Notas de INC-06 (indicadores de citas)

- **Página propia, no pestaña de Reportes**: Reportes exige `report:read` (sin EMPLOYEE) y los KPIs de citas usan `appointment:read`.
  Ruta `/panel/[slug]/agenda/indicadores` (`?desde&hasta&barbero`), enlazada desde la agenda y desde "Hoy en la agenda".
- **Rango**: días locales del negocio, ambos incluidos, hoy por defecto, máximo 92 (`VALIDATION` si se pasa o si está invertido). Las
  citas cuentan en el día local de `starts_at`. Barbero de otro negocio → NOT_FOUND.
- **Definiciones**: Citas = no canceladas (CIT-RN-25). Atendidas = COMPLETED sin asistencia anulada (las anuladas se informan aparte).
  Tasa de no asistencia = NO_SHOW ÷ (Atendidas + NO_SHOW), "—" si el denominador < 5. Llegadas sin cita = atendidas con `is_walk_in`.
  Visitas = días de `customer_visit_days` en el rango + atendidas sin cliente registrado (una por cita, CIT-RN-18); con barbero, solo
  los días con citas atendidas de ese barbero (los sellos no tienen barbero). Recurrentes = clientes con visitas en ≥ 2 días distintos
  del rango (sin el mínimo de 30 días de CIT-RN-30: la UI dice la definición). Ocupación = minutos de PENDING/CONFIRMED/COMPLETED
  (sin las anuladas, revisión PO N-2) ÷ minutos de turno menos días libres (tiempo real, también en cambio de hora).
  Ingreso estimado = suma de `price_cents` copiado en las atendidas ("precio de lista", no cobros).
- **Revisión PO**: B-1 los campos de ingreso se omiten del resultado sin `report:read` (EMPLOYEE no los recibe; la UI oculta la
  tarjeta y la columna). N-1 recurrentes = null ("—", "Elige un rango de 14 días o más") con menos de 14 días; etiqueta "(en el
  rango)". N-2 las asistencias anuladas no cuentan como minutos reservados; más de 100 % se muestra "> 100 %" con la pista de las
  llegadas sin cita. E2E de barbería en `tests/e2e/barbershop.spec.ts`.
- **Límites**: las llegadas sin cita pueden caer fuera de turno, así que la ocupación puede pasar de 100 %. Los barberos listados son
  los activos más los que tuvieron citas en el rango. Sin serie de no asistencia a 30 días ni KPIs de campañas (INC-12).

### Notas de INC-07 (consentimiento WhatsApp; cubre los incrementos técnicos 7 y 8)

- **Migración** `20261220000000_whatsapp_consent`: `phone_e164` en `customer_business_profiles` y `consent_records`. Diferencias con
  §2.3: sin `ConsentChannel.EMAIL`; orígenes `SIGNUP_FORM | CUSTOMER_PORTAL | STAFF | MIGRATION | ANONYMIZATION | PHONE_CHANGED`
  (el retiro por cambio de teléfono de PRO-RN-24 es una fila más, no un `revokeSource`); columnas `phone_e164` (número consentido),
  `text_version`, `note`, `actor_type`/`actor_id`, `ip` y `seq` (BIGSERIAL para desempatar filas de la misma transacción).
  El trigger rechaza UPDATE **y** DELETE (salvo la cascada al purgar el negocio, como `appointment_events`). No hay tablas
  `MarketingConsent` ni `ContactExclusion`: el estado vigente se calcula del libro (`currentConsent`).
- **Permisos**: `consent:read` (OWNER, MANAGER, super admin) y `consent:withdraw` (OWNER, MANAGER, EMPLOYEE) en lugar de
  `consent:manage`: el personal nunca registra altas (D5); un CHECK lo impide también en la BD.
- **Backfills** en SQL dentro de la migración (idempotentes): teléfono E.164 con la misma regla que `normalizePhone` (probado contra
  ella) y GENERAL GRANTED `MIGRATION` (`text_version = legacy-novedades`, `created_at` = alta del perfil) para `marketing_opt_in`.
- **Alta**: solo con sesión de confianza se registran consentimientos; una casilla sin marcar no retira nada; marcar de nuevo tras
  una baja crea un alta nueva (PRO-RN-23). `marketingOptIn` queda como proyección del canal GENERAL.
- **Contactable** (`isWhatsAppContactable`): WHATSAPP vigente, `phone_e164` presente e igual al número consentido, sin anonimizar.
  Falta (INC-09/INC-11): exclusión "no contactar", límites de frecuencia, deduplicación por número, revalidación al abrir.
  `appointments.guest_phone` nunca entra en este cálculo (N-8).
- **Redacción al anonimizar** (revisión PO B-1, migración `20261220000100_consent_redaction`): única excepción del trigger a
  "solo inserción": poner en NULL `phone_e164`, `ip` y `note` (con `redacted_at`) de filas de un perfil anonimizado, sin tocar
  ninguna otra columna. Se reconoce por la forma del cambio, no por una variable de sesión.
- **Revisión legal pendiente** del texto (Ley 8968), versión `wa-2026-12-v2` en `src/i18n/es.ts`.

### Notas de INC-08 (promociones: CRUD y ciclo de vida; PRO-01, PRO-02, PRO-03)

- **Modelo** (sigue el PO §2.1, no el `Promotion` de §2.3 de este documento): `benefit_type` PERCENT | FIXED_AMOUNT | CUSTOM,
  `benefit_value` entero (PERCENT 1-100; FIXED_AMOUNT en **centavos** de la moneda del negocio, igual que
  `catalog_services.price_cents`, con el mismo parser `parsePriceToCents`), `benefit_text` solo en CUSTOM (máx. 120),
  `template` PERCENT | FIXED | FREQUENCY | INACTIVE | CUSTOM (sin cumpleaños, P2), `created_by_id` sin FK (como en
  `appointments`). Sin `FREE_SERVICE`, `service_id` ni `ARCHIVED`. `@@unique([id, business_id])` listo para la FK compuesta de
  `campaigns` (INC-11).
- **CHECKs** (PRO-RN-04): `promotions_benefit_chk` (forma exacta del beneficio por tipo, con `COALESCE(..., false)` para que un
  NULL no pase), `promotions_dates_chk` (`starts_at < ends_at`), `promotions_text_chk` (nombre 1-80, descripción ≤ 500,
  condiciones ≤ 1000). RLS `FORCE` con la política `tenant_isolation` de siempre.
- **Fechas**: el formulario usa días de calendario en la zona del negocio. `starts_at` = 00:00 local del primer día; `ends_at` =
  00:00 local del día **siguiente** al último (exclusivo). Crear o editar un borrador con el fin ya vencido da error de campo.
- **Estado efectivo** (`effectiveStatus`, calculado al leer, sin cron; PRO-RN-02): ENDED guardado → ENDED; ACTIVE o PAUSED con
  `ends_at <= now` → ENDED; **ACTIVE con `starts_at` futuro → SCHEDULED ("Programada")**: está publicada pero no vigente, así
  que `canPrepareCampaign` (solo efectiva ACTIVE, PRO-RN-03) la rechaza hasta que empiece; **DRAFT sigue DRAFT aunque sus
  fechas hayan pasado** (nunca se publicó y se puede corregir), pero activarlo con el fin vencido da `END_IN_PAST`.
- **Transiciones**: la matriz del PO. Se validan contra el estado efectivo: una promoción vencida por fecha no se pausa,
  reanuda ni finaliza (`ALREADY_ENDED`, CA-PRO-02). Repetir el estado actual no hace nada (doble clic). Fila bloqueada con
  `FOR UPDATE`.
- **Edición**: DRAFT todo (`promotionDraftSchema`); ACTIVE/PAUSED/programada solo descripción, condiciones y fin
  (`promotionLiveSchema`; lo demás se ignora). El fin solo se extiende: quitarlo cuenta como extensión; poner fecha a una
  promoción sin fin la acortaría y se rechaza (para cortarla está "Finalizar"). Finalizada (también por fecha): nada.
- **Duplicar** se permite desde cualquier estado (el caso principal es ENDED): borrador nuevo "(copia)" que empieza hoy (o en su
  inicio original si es futuro) y conserva la duración.
- **Permisos** (PO §0.1): `promotion:read` (OWNER, MANAGER, super admin) y `promotion:manage` (OWNER, MANAGER). El EMPLOYEE no
  ve la sección (FORBIDDEN en el servicio; la entrada de menú se oculta). El DEV §3 daba `manage` al super admin; manda el PO
  (solo lectura).
- **Auditoría** (PRO-RN-28): `promotion.created|updated|activated|paused|resumed|ended|duplicated` (metadatos sin texto libre).
- **Etiqueta del beneficio** `benefitLabel` ("15 % de descuento", `formatMoney` + " de descuento", o el texto): la reutilizará
  la variable `{beneficio}` de INC-10.
- **UI**: lista con insignias de estado efectivo, alta en dos pasos (tarjetas de tipo → formulario con el beneficio
  preconfigurado), detalle con acciones de ciclo de vida (con confirmación), edición según estado y "Duplicar como borrador".
  Entrada "Promociones" en el menú (en el celular queda en "Más").
- **Abierto para el PO**: ¿una promoción "Programada" debería admitir campañas de anuncio antes de empezar? Hoy no.

#### Revisión INC-08 aplicada (rama `fix/promociones-revision`)

- **B-1**: en la edición en vivo, la fecha vacía u omitida conserva el fin (`nextLiveEndsAt` en `domain.ts`); quitarlo
  exige la casilla `noEnd` "Sin fecha de fin" (solo visible si hay fin, con el aviso de que es irreversible; manda sobre la
  fecha prellenada). Sin fin actual no se ofrece fecha. `description`/`terms` omitidos se conservan y solo `""` los borra
  (`promotionLiveSchema`; la acción usa `formToObject(form, { keepEmpty: PROMOTION_CLEARABLE_FIELDS })` para distinguir
  ambos casos). `promotion.updated` registra `metadata.endsAt: { from, to }` (ISO o `null`) cuando el fin cambia.
  `updatePromotion(..., {})` ya no cambia nada. Sin migración.
- **N-1**: un borrador con el fin vencido muestra un aviso con `errors.activateEndInPast` (campo `endPassed` en la vista).
- **N-2**: "Pausar" en una programada usa `confirm.PAUSED_SCHEDULED`. **N-4**: ejemplo de monto fijo sin símbolo de moneda.
  **N-5**: se quitó `errors.changedMeanwhile` (sin uso). N-3 ya se resolvió en INC-09.
- **UI/UX** (lista, alta, detalle): controles de 44 px con texto de 16 px en el celular, botones de acción y envío `lg`
  con estado "Guardando…", enlace estirado a toda la tarjeta en la lista, estado vacío con botón de alta, íconos
  decorativos `aria-hidden`, porcentaje con `min`/`max` e `inputmode`.

### Notas de INC-09 (segmentos con conteo de contactables y lista "no contactar"; PRO-04, PRO-05, PRO-RN-05 a 07, 23, 25, 26)

- **Lista "no contactar"** (migración `20261222000000_contact_exclusions`, tabla `contact_exclusions`): `business_id`,
  `phone_e164` (CHECK E.164), `reason` (enum `ContactExclusionReason`: CUSTOMER_REQUEST, REPLIED_STOP, COMPLAINT,
  WRONG_NUMBER, OTHER; **códigos fijos, sin texto libre**, para no guardar datos personales en el motivo), `created_by_id`,
  `created_at`, `removed_at`, `removed_by_id`. RLS `FORCE`. Va por número, no por perfil: sobrevive a nuevos registros.
- **Historial = baja lógica**: quitar marca `removed_at`/`removed_by_id`; un trigger solo admite esa actualización (y DELETE
  solo en la cascada al purgar el negocio). Índice único parcial `(business_id, phone_e164) WHERE removed_at IS NULL`: una
  fila vigente por número; volver a agregar crea otra fila. Agregar usa `INSERT … ON CONFLICT DO NOTHING` (repetir no falla).
- **Permisos**: permiso nuevo `contact:exclude` (OWNER, MANAGER; ni EMPLOYEE ni super admin) para agregar o quitar
  (PRO-RN-23). Ver la lista usa `consent:read` (OWNER, MANAGER, super admin en lectura). No se creó `consent:manage`: INC-07 lo
  separó en `consent:read`/`consent:withdraw` y el EMPLOYEE solo registra bajas. Segmentos: conteos con `promotion:read`; el
  perfil de ejemplo (`sampleContactable`, para la vista previa de INC-10) con `promotion:manage` y solo devuelve id y primer nombre.
- **Auditoría**: `contact_exclusion.added` (motivo, origen LIST o PROFILE y, si viene de la ficha, `profileId`) y
  `contact_exclusion.removed`. Sin el número en los metadatos (igual que el consentimiento).
- **Actividad**: día local del negocio con un sello STAMP (`stamp_transactions`, incluidos los de cita) o una visita no anulada
  (`customer_visit_days`). Se cuentan días (`count(DISTINCT día)`), no eventos. Un sello de una cita cuya asistencia se anuló
  sigue contando (es un STAMP; definición literal del PO).
- **Ventanas**: "los últimos D días" = de hoy − D a hoy, fechas locales e inclusivas (el día D exacto cuenta). INACTIVE es el
  complemento: última actividad (o alta, si nunca tuvo) **anterior** a hoy − D. NEW: alta local ≥ hoy − D. NEAR_REWARD: tarjeta
  ACTIVE no vencida, programa ACTIVE, `1 ≤ stampsRequired − stampCount ≤ K` y **esa tarjeta** sin recompensa AVAILABLE no
  vencida. REWARD_AVAILABLE: recompensa AVAILABLE con `expires_at` nulo o futuro. Validación Zod con los defaults del PO;
  `minDays ≤ days`. BIRTHDAY no existe (P2).
- **Contactables y precedencia** (`computeReach`, puro): cada perfil cuenta en UN solo motivo, en este orden:
  1) `NO_CONSENT` (sin WHATSAPP GRANTED vigente), 2) `INVALID_PHONE` (sin E.164 o distinto del número consentido),
  3) `EXCLUDED` (número en la lista), 4) `FREQUENCY_LIMIT`, 5) `DUPLICATE_PHONE`. Así segmento = contactables + suma del
  desglose (CA-PRO-03). La deduplicación (PRO-RN-26) compite solo entre perfiles que pasaron 1-4: gana el más reciente
  (`created_at`, luego id); si el perfil más reciente no tiene consentimiento, el otro sí cuenta.
- **Límite de frecuencia** (PRO-RN-25): regla pura `withinFrequencyLimit` (máx. 2 en 30 × 24 h móviles; ≥ 7 × 24 h desde el
  último), por número E.164. La fuente es la interfaz `MarketingSendHistory`; la implementación actual `campaignSendHistory`
  devuelve cero envíos porque no hay campañas. **TODO(INC-11)**: leer `campaign_recipients` MARKED_SENT/`sent`.
- **N-8**: los segmentos solo leen perfiles; `appointments.guest_phone` nunca entra (prueba explícita: citas de invitado con
  números consentidos en otros perfiles no cambian ningún conteo ni se consultan en el historial de envíos).
- **UI**: `/promociones/segmentos` (formulario GET: selector + parámetros, "Segmento: N · Contactables: M", desglose con los 5
  motivos y la sugerencia del PO cuando hay 0 contactables, en "tú"); enlace desde la lista y desde el detalle de la promoción
  con el segmento sugerido por tipo (Frecuencia → Frecuentes, Te extrañamos → Inactivos). `/promociones/no-contactar` (alta
  con motivo, quitar con confirmación, quitados recientes). En la ficha del cliente: aviso si el número está bloqueado y la
  acción "No contactar" (OWNER/MANAGER, con motivo).
- **Revisión PO (aprobado con observaciones)**: la anonimización **conserva** el número en la lista (lista de supresión;
  prueba N-1); NEAR_REWARD sigue por tarjeta; el límite de frecuencia sigue por número (INC-11 sumará los envíos por
  perfil). Aplicado: pruebas N-1 y N-2 (sello de cita con asistencia anulada cuenta; INACTIVE con solo sellos); N-3
  `noConsentWithdrawn` ("de ellos, N se dieron de baja", sin cambiar la suma); textos N-4; N-5 etiquetas de auditoría para
  todas las acciones de `src/server` (incluidas `contact_exclusion.*`, `promotion.*`, citas y consentimiento) con una prueba
  unitaria (`tests/unit/audit-labels.test.ts`) que falla si una acción nueva no tiene etiqueta.
- **Preguntas originales al PO** (resueltas arriba): (1) ¿la anonimización debe quitar el número de la lista? Hoy se conserva (sirve para respetar la
  oposición; es un dato personal mínimo). (2) ¿NEAR_REWARD debe excluir al cliente si tiene una recompensa disponible en
  **otra** tarjeta? Hoy se mira por tarjeta. (3) El límite de frecuencia se aplica por número; ¿o por perfil?

### Notas de INC-10 (compositor, variables y vista previa; PRO-06, PRO-07, PRO-RN-08 a 13, CA-PRO-05)

- **División INC-10 / INC-11**: INC-10 = campaña en **DRAFT** (promoción + segmento + parámetros + mensaje). INC-11 =
  preparar destinatarios (snapshot), wa.me, abrir/enviado/saltar, límite de frecuencia y `campaign:send`. No hay envío.
- **Modelo** (migración `20261223000000_campaigns`, tabla `campaigns`; sigue el PO §2.1, no el `Campaign` + `MessageTemplate`
  + `Segment` de §2.3 de este documento): `promotion_id` con FK compuesta `(promotion_id, business_id)` → `promotions`
  (NO ACTION), `segment` (enum `CampaignSegment`, los 7 de INC-09) + `segment_params` JSONB (sin la clave `segment`; se
  vuelven a validar con `segmentInputSchema` al leer), `message_template`, `channel` (`WHATSAPP_MANUAL`; el enum ya trae
  `WHATSAPP_API`), `status` DRAFT | PREPARED | CLOSED, `created_by_id` sin FK, y **`prepared_at`/`prepared_by_id` ya
  creados** (NULL en DRAFT) para que INC-11 no necesite otra migración. CHECKs: plantilla 1-600 (tras `btrim`), params
  objeto JSON, DRAFT sin datos de preparación y PREPARED con `prepared_at`. RLS `FORCE`. El pie de baja **no** se guarda.
- **Reglas**: crear y editar exigen la promoción en estado efectivo ACTIVE, leída con `FOR SHARE` (un cambio de estado
  simultáneo, que toma `FOR UPDATE`, espera); una "Programada" no admite campañas (revisión de INC-08). Eliminar un
  borrador se permite en cualquier estado de la promoción; una campaña que ya no es DRAFT no se edita ni se elimina.
- **Permisos**: ver la lista con `promotion:read`; crear, editar, eliminar y la vista previa (muestra un primer nombre real)
  con `promotion:manage`. EMPLOYEE → FORBIDDEN; super admin solo lectura; IDs de otro negocio → NOT_FOUND.
- **Auditoría**: `campaign.created|updated|deleted` con `promotionId`, segmento y parámetros (y `messageChanged` al editar);
  nunca el texto del mensaje. Etiquetas en `ACTION_LABELS`.
- **Renderizador** (`composer-domain.ts`, puro, se usa también en el navegador): variables `{nombre_cliente}` (primer
  nombre con `firstName`: tabuladores y saltos separan palabras, sin caracteres de control ni de formato, máx. 40 sin
  partir un emoji; vacío → "cliente"), `{nombre_negocio}`, `{nombre_promocion}`, `{beneficio}` (`benefitLabel`) y
  `{fecha_vencimiento}` (`endsAt − 1 ms` en la zona del negocio, "24 de diciembre"). Reemplazo en una sola pasada. Errores
  en orden: vacío; `Variable desconocida: {x}` (CA-PRO-05; también mayúsculas, espacios o `{}`); llaves sueltas o dobles;
  solo variables (sin letras ni números propios); `{fecha_vencimiento}` sin fin (PRO-RN-09 en "tú"); largo. Pie fijo en
  "tú" tras una línea en blanco. `waMeUrl(e164, texto)` = `https://wa.me/<dígitos>?text=` + `encodeURIComponent`.
- **Largo (PRO-RN-10) y peor caso**: 600 caracteres del mensaje renderizado **con el pie**, contados en unidades UTF-16
  (`String.length`, como `maxlength`; un emoji cuenta 2: conservador para la URL). Al guardar se valida renderizando con
  un `{nombre_cliente}` de 40 caracteres (`WORST_CASE_CUSTOMER_NAME`, el máximo que deja `firstName`; prueba unitaria con
  nombres largos, emojis y caracteres de formato). Los demás valores son fijos **al guardar**, pero pueden cambiar
  después (extender o quitar `endsAt`, renombrar el negocio): se **revalidan** con el contexto actual (ver la revisión de
  abajo). El contador de la UI muestra el largo de peor caso.
- **Vista previa (PRO-RN-12, PRO-RN-06)**: `previewCampaign` reutiliza `previewSegment` (conteo y desglose en vivo) y
  `sampleContactable` (solo id y primer nombre; el id no sale del servidor); con 0 contactables usa "María". El navegador
  vuelve a pedir el alcance al cambiar el segmento (pausa de 400 ms, descarta respuestas viejas) y renderiza el mensaje
  localmente en cada tecla.
- **UI**: tarjeta "Campañas por WhatsApp" en el detalle de la promoción (lista de borradores con segmento, fecha, extracto,
  Editar y Eliminar con confirmación; "Nueva campaña" solo si está vigente; si no, el motivo). Compositor: segmento con el
  selector de INC-09 (se extrajo `SegmentFields` de `SegmentPicker` y `ReachSummary` de la página de segmentos), chips
  que insertan la variable en el cursor (`{fecha_vencimiento}` deshabilitado si no vence, con la explicación), textarea
  con contador y error en línea (al salir del campo; el exceso de largo en vivo), burbuja tipo WhatsApp y "Guardar
  borrador". **"Preparar envío" se muestra deshabilitado** con "Disponible pronto" (o, con 0 contactables, la sugerencia
  del PO §2.6); guardar el borrador sí se permite con 0 contactables (el consentimiento puede llegar después).
- **UI/UX aplicado** (skill ui-ux-pro-max): controles de 44 px o más y texto de 16 px en el celular, etiqueta visible y
  ayuda persistente, error debajo del campo con `aria-describedby`, conteo en región `aria-live` y `aria-busy` mientras
  recalcula, el exceso de largo se anuncia una sola vez (no en cada tecla), spinner con `motion-reduce`, color + texto
  (nunca solo color), confirmación antes de eliminar, estado "Guardando…", íconos Lucide con `aria-hidden`, sin colores,
  fuentes ni dependencias nuevas (`Textarea` ahora acepta `ref`).
- **Abierto para el PO**: (1) ¿editar un borrador mientras la promoción está pausada? Hoy no (solo eliminarlo). (2) ¿Bloquear
  también "Guardar borrador" con 0 contactables? Hoy solo se bloquea "Preparar". (3) Contar el largo en caracteres
  visibles en vez de UTF-16 (un emoji cuenta 2 hoy).

#### Revisión INC-10 aplicada (aprobado con observaciones)

- **Fallos del PO**: en pausa el borrador solo se elimina (no se edita); se permite guardar con 0 contactables; el largo
  se sigue contando en UTF-16.
- **N-1**: `revalidateCampaignDraftTx(tx, businessId, campaign, promotion?)` en `campaigns.ts` vuelve a ejecutar
  `validateTemplate` con la promoción y el negocio actuales y devuelve el error o null. **INC-11 debe llamarla al
  preparar**, dentro de la transacción con la promoción bloqueada, y responder VALIDATION en `messageTemplate`.
  `listPromotionCampaigns` y `getCampaignComposer` devuelven `problem` en cada DRAFT; la lista y el compositor muestran
  "Este borrador necesita cambios: {error}" y el compositor muestra el error del campo al cargar. Pruebas: "Sin fecha de
  fin" con `{fecha_vencimiento}` y un negocio renombrado que pasa de 600 quedan marcados.
- **N-3**: con la promoción no vigente, la pantalla del borrador lo muestra en solo lectura (segmento, mensaje completo y
  el aviso de N-1 si aplica) antes de "Eliminar borrador".
- **N-4**: `counterHint` dice "40 caracteres… Los emojis cuentan como 2."; `prepareSoon` es "Aún no disponible: pronto
  podrás…"; con 0 contactables se ven la sugerencia y `prepareSoon`.
- **Pendiente para INC-11**: N-2 (orden de validación al preparar) y N-5 (campaña no DRAFT abierta por URL).

### Notas de INC-11 (envío manual asistido por wa.me; PRO-08, PRO-09, PRO-10, PRO-14, PRO-RN-03, 05, 14 a 19, 25 a 29)

- **Modelo** (migración `20261224000000_campaign_recipients`, tabla `campaign_recipients`): `campaign_id` y `profile_id` con
  FKs compuestas `(…, business_id)`, `phone_e164` y `rendered_message` (snapshot, PRO-RN-06), `status` PENDING | OPENED |
  MARKED_SENT | SKIPPED | EXCLUDED, `opened_at`, `marked_sent_at`, `marked_by_id`, `skipped_at`, `skipped_by_id` (para
  deshacer), `excluded_at`, `excluded_reason` (enum: NO_CONSENT, INVALID_PHONE, EXCLUDED, FREQUENCY_LIMIT, ANONYMIZED) y
  `redacted_at`. Únicos `(campaign_id, profile_id)` y `(campaign_id, phone_e164)`. CHECKs (con `COALESCE(…, false)`):
  coherencia de cada estado (MARKED_SENT exige `opened_at`, `marked_sent_at ≥ opened_at` y `marked_by_id`; EXCLUDED exige
  motivo y fecha), E.164 y mensaje de 1 a 600 salvo redactado (entonces ambos NULL). **Trigger** `campaign_recipients_snapshot_guard`:
  la fila nace PENDING y sin redactar; campaña, perfil, número y mensaje no cambian, salvo la redacción de un perfil ya
  anonimizado (reconocida por su forma, como `consent_records` en INC-07); DELETE solo en la cascada al purgar el negocio.
  RLS `FORCE`. Permiso nuevo `campaign:send` (OWNER, MANAGER).
- **Preparar** (`campaign-send.ts`, `prepareCampaign`): `assertPermission` primero (sin E/S), luego el orden de N-2:
  promoción `FOR UPDATE` + `canPrepareCampaign`, campaña `FOR UPDATE` (DRAFT), `revalidateCampaignDraftTx` (VALIDATION en
  `messageTemplate`), segmento y contactables con `segmentReachTx` en la misma transacción (precedencia y desglose de INC-09),
  tope de **100** (los perfiles más recientes primero, el orden de la deduplicación), mensaje renderizado por destinatario con
  su `firstName`, filas PENDING y campaña PREPARED con `prepared_at`/`prepared_by_id`. 0 contactables → PRECONDITION con la
  sugerencia del PO. **Idempotente**: si ya está PREPARED devuelve `alreadyPrepared` sin crear ni auditar (dos "Preparar" a la
  vez se ordenan en el bloqueo). Auditoría `campaign.prepared` solo con conteos (segmento, contactables, preparados, fuera por
  el tope, desglose). Los que quedan fuera por el tope se informan en la confirmación y en el aviso final ("prepáralos en otra
  campaña"); no se guardan.
- **Límite de frecuencia real** (`campaignSendHistory`): cuenta los destinatarios **MARKED_SENT** de los últimos 30 días cuyo
  número es el del cliente **o** cuyo perfil es alguno de los perfiles del segmento con ese número (unión sin duplicar;
  INC-09 fallo 3). Una marca deshecha deja de contar. La interfaz `MarketingSendHistory` recibe ahora `profilesByPhone`
  (opcional). Conteo en vivo, vista previa y preparar usan la misma fuente.
- **Hora de la base**: todas las marcas (`opened_at`, `marked_sent_at`, `skipped_at`) y todas las comparaciones (estado
  efectivo de la promoción al operar, ventana de frecuencia, ventana para deshacer) usan `clock_timestamp()` leído **después**
  de los bloqueos. `previewSegment`, `sampleContactable` y `previewCampaign` usan la hora de la base si no reciben `now` (una
  prueba fallaba de forma intermitente por el redondeo a milisegundos al mezclar relojes).
- **Acciones por destinatario** (individuales; no hay "marcar todos"): bloqueo promoción `FOR SHARE` → campaña `FOR SHARE` →
  destinatario `FOR UPDATE` (pausar toma `FOR UPDATE` y espera; el orden evita interbloqueos con preparar).
  - **Abrir**: PENDING u OPENED; promoción vigente (si no, "La promoción está pausada" o el mensaje de finalizada); revalida con
    `exclusionReasonOf` (consentimiento, teléfono, lista y frecuencia) más "el número preparado sigue siendo el del perfil". Si
    falla, queda EXCLUDED con el motivo, se audita y se devuelve `{ opened: false }` **sin lanzar error** (un error desharía la
    exclusión). Si pasa, OPENED (la hora solo la primera vez; se audita solo la primera) y se devuelve el enlace wa.me.
  - **Lo envié**: solo desde OPENED (CA-PRO-06) y con la promoción vigente; repetir no cambia nada ni audita (dos a la vez →
    una marca y una auditoría).
  - **Saltar**: desde PENDING u OPENED. **Deshacer**: MARKED_SENT → OPENED, SKIPPED → OPENED o PENDING, durante [marca, marca +
    10 min). Saltar y deshacer se permiten con la promoción pausada (no contactan a nadie; corrigen errores).
  - **Cerrar** (opcional): PREPARED → CLOSED; después no se abre ni se marca. Auditoría `campaign.closed` con las métricas.
  - Auditoría `campaign_recipient.opened|excluded|marked_sent|skipped|undone` con `campaignId`, `profileId` y los estados;
    nunca el número ni el texto.
- **Métricas** (`campaignMetrics`, PRO-RN-19 en "tú"): "Preparados", "Abiertos en WhatsApp" (filas con `opened_at`, aunque
  después se saltaran o excluyeran), "Marcados como enviados (confirmado por ti)" y "Saltados / excluidos", más la barra
  "N de M marcados como enviados" y la nota "No sabemos si el mensaje se entregó o se leyó". Con `promotion:read` se ven las
  métricas; la lista de destinatarios (primer nombre y número enmascarado `+506 •••• 1234`) solo con `campaign:send`.
- **Anonimización** (PRO-RN-27): después de marcar el perfil, `redactCampaignRecipientsForAnonymizationTx` pasa sus PENDING y
  OPENED a EXCLUDED (ANONYMIZED) y borra número y mensaje de **todas** sus filas (las marcas y fechas se conservan para las
  métricas). La auditoría `customer.anonymized` lleva `campaignRecipientsExcluded`. La exportación incluye `campaignMessages`
  (promoción, estado, número, mensaje y fechas).
- **UI**: en el compositor, "Preparar envío (N)" (con `campaign:send`) prepara el borrador **guardado**: deshabilitado con
  cambios sin guardar, en un borrador nuevo (al crear se va a la edición) o con 0 contactables, cada caso con su motivo;
  confirmación con "Segmento · Contactables", la advertencia "Se enviará desde tu WhatsApp, uno por uno" y el aviso del tope.
  Una campaña no DRAFT abierta en el compositor redirige a `/campanas/[id]/envio` (INC-10 N-5). Detalle: aviso si la
  promoción está pausada o finalizada o la campaña cerrada, métricas, progreso, recordatorio "Si alguien responde BAJA,
  regístralo aquí" (lista no contactar y ficha del cliente desde su nombre) y tarjetas con "Abrir WhatsApp", "Lo envié",
  "Saltar", "Abrir de nuevo" y "Deshacer". "Abrir WhatsApp" abre la pestaña **dentro del toque** (`window.open` en blanco) y
  la dirige al enlace cuando el servidor responde; si el navegador la bloquea, aparece el enlace como botón de respaldo; si el
  cliente quedó excluido, se cierra la pestaña y se avisa. Entre las 20:00 y las 8:00 del negocio, un diálogo que se puede
  ignorar ("Abrir de todos modos", y "No volver a avisarme en esta sesión"). Tras marcar o saltar, el foco pasa al siguiente.
- **UI/UX aplicado** (skill ui-ux-pro-max): botones de 48 px (`size="lg"`) a todo el ancho en el celular y separados 8 px,
  `touch-action: manipulation`, estado "Abriendo…"/"Preparando…" con spinner `motion-reduce`, estado con texto + color
  (nunca solo color), barra de progreso con `role="progressbar"` y `aria-valuetext`, región `aria-live` en el progreso,
  diálogos con salida ("Esperar", "Cancelar") y velo al 40 %, íconos Lucide con `aria-hidden`, toasts de confirmación,
  deshacer visible durante la ventana, sin colores, fuentes ni dependencias nuevas.
- **Decisiones abiertas para el PO**: (1) tras anonimizar, el número se borra de los destinatarios: un perfil nuevo con ese
  número ya no hereda el cupo de frecuencia (solo la lista "no contactar" sobrevive); (2) "Abiertos en WhatsApp" cuenta
  también a quienes después se saltaron o excluyeron; (3) los que quedan fuera por el tope no se guardan (solo el aviso y
  la auditoría); (4) saltar y deshacer se permiten con la promoción en pausa.

#### Revisión INC-11 aplicada (aprobado con cambios)

- **Fallos del PO**: las 4 decisiones abiertas se aprueban tal como están.
- **B-1**: "Lo envié" ya no exige la promoción vigente (solo campaña PREPARED y estado OPENED); en la UI usa `canCorrect`.
  Pausar o finalizar solo bloquea **abrir**. Avisos `banner.PAUSED/ENDED`: "Puedes confirmar o saltar los chats que ya
  abriste". Prueba: en pausa y finalizada, marcar un OPENED funciona y abrir sigue en PRECONDITION.
- **B-2**: `campaignSendHistory` cuenta MARKED_SENT **y OPENED**, con fecha `COALESCE(marked_sent_at, opened_at)`; una marca
  deshecha vuelve a OPENED y sigue contando; SKIPPED y EXCLUDED no cuentan. `recheckTx` pasa `excludeRecipientId` para que
  la fila propia no lo excluya ("Abrir de nuevo"). Pruebas: OPENED cuenta al preparar, OPENED en A bloquea abrir en B, la
  fila propia no bloquea, 7 días entre abiertos (6 días fuera, 8 días dentro), deshacer sigue contando y saltar no.
  `segments.frequencyNote` lo dice.
- **B-3**: copy de `prepareConfirmCap` y `preparedLeftOut`: "cuando termines esta campaña, prepara otra con el mismo segmento".
- **N-1**: insignia "Marcado como enviado". **N-4**: la lista se ordena como en la preparación (perfil más reciente primero,
  luego id del perfil), sin reordenar por estado (una fila no salta al marcarla). **N-5**: al cerrar con OPENED, el diálogo
  avisa "Tienes {n} chats abiertos sin confirmar…" (`metrics.openedUnconfirmed`).

### Notas de INC-13 (recordatorio de cita por wa.me; CIT-18)

- **Archivos**: reglas puras en `barbershop/reminder.ts` (elegibilidad, teléfono, plantilla); servicio en
  `barbershop/reminder-service.ts` (`getAppointmentReminder` para la vista previa, `openAppointmentReminder` al tocar);
  acción `openReminderAction` en `agenda/actions.ts`; botón cliente `agenda/[appointmentId]/reminder-button.tsx`; tarjeta
  "Recordatorio por WhatsApp" en la ficha de la cita. Migración `20261225000000_appointment_reminder`: solo
  `ALTER TYPE "AppointmentEventType" ADD VALUE 'REMINDER_OPENED'`.
- **Reutiliza**: `waMeUrl` y `cleanValue` (ahora exportado) de `composer-domain.ts`, `firstName` de `segments-domain.ts`,
  `normalizePhone`/`formatPhone` de `phone.ts`, la tabla `contact_exclusions` ("no contactar"), `isQuietHours` de
  `send-domain.ts` (PRO-RN-29), `recordEvent` (ahora exportado) y `lockAppointment` de la agenda, y el patrón "abrir la
  pestaña dentro del toque + enlace de respaldo" de `recipient-list.tsx`.
- **Decisiones (conservadoras, a confirmar por el PO)**:
  1. *Mensaje de servicio*: plantilla fija en "tú" (`es.agenda.reminder.template`): saludo con primer nombre (sin nombre:
     "Hola, te recordamos…", no "Hola cliente"), negocio, "{servicio} con {barbero}", "{día} {d} de {mes} a las {HH:MM}"
     en la zona del negocio y, solo si existen, "Dirección:" y "Teléfono:" del negocio (`businesses.address/phone`; el
     teléfono se formatea si se puede normalizar). Cierre: "Si no puedes venir, avísanos respondiendo este mensaje." **Sin
     texto libre ni contenido promocional** y sin pie de baja (no es marketing). Reemplazo en una sola pasada y sin
     patrones de `replace` (un "$&" o "{negocio}" en un nombre queda literal). No cuenta en el límite de frecuencia:
     no crea campañas ni destinatarios.
  2. *Elegibilidad*: PENDING o CONFIRMED con inicio futuro (`startsAt > now`); desde el inicio ya no. **Sin ventana
     adicional** (se puede desde que se agenda, hasta 60 días antes): pregunta abierta si se limita a 48 h.
  3. *Teléfono*: con perfil, su `phone_e164` (no se mira el de invitado; perfil anonimizado → bloqueado); sin perfil,
     `guest_phone` normalizado con el país del negocio. **No exige consentimiento de marketing**. "No contactar" vigente
     → **bloquea** con explicación. Inválido o vacío → bloquea. Fijo → se permite con aviso "poco probable que tenga
     WhatsApp" (igual que `phone.ts`: no se bloquea por tipo hasta verificar rangos con SUTEL).
  4. *Registro*: cada apertura agrega un evento `REMINDER_OPENED` a `appointment_events` (solo inserción, RLS forzada;
     `data = { source: "PROFILE" | "GUEST" }`) y una auditoría `appointment.reminder_opened` con `{ source, repeat }`,
     **sin teléfono ni texto**. Abrir otra vez se permite (otro evento, `repeat: true`). La ficha muestra "Recordatorio
     abierto el … por …" (último evento) y el historial lo lista. Se revalida con la cita bloqueada (`FOR UPDATE`).
  5. *Permiso*: `appointment:manage` (OWNER, MANAGER y EMPLOYEE: la recepción). Super admin: FORBIDDEN (no opera).
     Cita de otro negocio → NOT_FOUND.
  6. *Horario*: entre 20:00 y 8:00 del negocio, diálogo "Es tarde para escribir" que se puede ignorar (y no volver a
     mostrar en la sesión, clave propia `selloclub:reminder-night-dismissed`). No bloquea.
- **UI**: la tarjeta aparece en citas activas (o si ya hubo un recordatorio): destino formateado y de dónde sale, vista
  previa del texto exacto y botón de 44 px+ a lo ancho en móvil. No se agregó la acción en la lista del día (opcional en
  el pedido): la ficha de la cita queda a un toque y así la vista previa siempre se ve antes de abrir.
- **N-8 sigue**: el recordatorio no toca perfiles, consentimiento, campañas ni segmentos. Prueba: tras recordar a un
  invitado, el alcance de "Todos" y los contactables no cambian, el número no aparece en perfiles, consentimientos,
  destinatarios ni en el historial de envíos de marketing.
- **Pruebas**: `tests/unit/barbershop-reminder.test.ts` (zona horaria, primer nombre, sin texto libre, dirección y teléfono
  opcionales, codificación del enlace, elegibilidad y precedencia del teléfono) y
  `tests/integration/appointment-reminder.test.ts` (estados y solo futuro, precedencia, anonimizado, "no contactar",
  inválido/vacío/fijo, evento y auditoría sin datos, repetir, permisos por rol, IDOR/RLS entre negocios, N-8).

#### Revisión INC-13 aplicada (aprobado con cambios)

- **Fallos del PO**: (a) sin ventana; (b) "no contactar" bloquea; (c) fijos con aviso; (d) dirección y teléfono del
  negocio si existen; (e) sin atajo en la lista del día; (f) desactualizado solo por reprogramar o cambiar el cliente.
- **B-1**: `getAppointmentReminder` devuelve `lastOpenedStale: "RESCHEDULED" | "CUSTOMER_CHANGED" | null`
  (`lastReminderState`: un `RESCHEDULED`, o un `UPDATED` con `data.customerChanged = true`, posterior al último
  `REMINDER_OPENED` en el orden del historial `created_at, id`; cambiar solo las notas no cuenta). La tarjeta muestra el
  aviso `agenda.reminder.stale.*` y el botón vuelve a "Enviar recordatorio por WhatsApp". Abrir de nuevo lo limpia.
  Prueba de integración: notas → no; reprogramar → RESCHEDULED; abrir → null; cambiar cliente → CUSTOMER_CHANGED.
- **B-2**: `exclusions.description` dice que también bloquea los recordatorios de citas (texto del PO).
- **N-2**: `problems.INVALID_PHONE` menciona "o en los datos de la cita" (sirve para invitados).

### Notas de INC-12 (vista de semana y filtro de varios barberos; CIT-05 P1)

- **Ruta**: la misma `/panel/[slug]/agenda` con `?vista=semana` (sin `vista` = día). Así fecha y barberos se conservan al cambiar
  de vista con el selector "Día | Semana" y los enlaces existentes a la agenda siguen igual. `fecha` puede ser cualquier día de la
  semana; se normaliza al lunes.
- **Semana**: de lunes 00:00 a lunes siguiente 00:00 **locales** del negocio (lunes primero, como el editor de horarios),
  convertidos a UTC; una sola consulta de citas para el rango. Las citas caen en el día local de `starts_at` (23:30 local que en
  UTC ya es el día siguiente queda en su día). Reglas puras en `barbershop/agenda-week.ts` (`weekStartOf`, `weekDates`,
  `localWeekBounds`, `groupByLocalDay`, `professionalDayOff`, `readProfessionalFilter`, `agendaHref`), con pruebas unitarias.
- **Servicio** `getAgendaWeek` (`appointment:read`, igual que el día; Zod `agendaWeekSchema`). Por día: citas (hora, primer nombre
  del cliente o invitado, servicio, barbero, estado), cuántas **no canceladas** hay (CIT-RN-25), barberos que no atienden
  (`NO_SHIFT` sin turno ese día de la semana, `TIME_OFF` con días libres que cubren todos sus turnos; un bloqueo parcial no cuenta)
  y `closed` si ninguno de los barberos **activos** mostrados atiende (los inactivos nunca cuentan ni salen como libres). La vista es de solo lectura: cada cita abre su detalle y cada día abre la
  vista de día, donde están las acciones.
- **Filtro de varios barberos** (día y semana): `?barbero=<id>&barbero=<id>` (formulario GET con casillas, sin JS; el enlace se
  comparte). Zod: UUID, sin repetir, máximo 20; la página descarta lo inválido antes de llamar (`readProfessionalFilter`) para que
  un enlace viejo no rompa. `?barbero=<id>` único de antes sigue funcionando. "Todos" quita el filtro.
  - Opciones del filtro: activos + los que tienen citas en el rango (inactivos incluidos, misma regla de INC-03) + los pedidos que
    son del negocio. **Un barbero de otro negocio (o borrado) se ignora** y no da NOT_FOUND (convención de la vista de día: un
    enlace no debe romper la agenda); si no queda ninguno válido se ve a todos.
  - "Nueva cita", "Llegada sin cita" e "Indicadores" reciben el barbero solo si hay exactamente uno elegido (aceptan uno solo).
    Indicadores recibe la semana como rango.
- **UI** (celular primero): en el celular la semana es una lista vertical por día; desde `lg` una rejilla de 7 columnas. Hoy con
  borde y la insignia "Hoy" (no solo color); "Sin citas" en días vacíos; el estado va como texto en la insignia; las canceladas
  atenuadas y tachadas. Objetivos táctiles de 44 px en navegación, casillas, días y citas. Sin colores, fuentes ni dependencias
  nuevas.
- **Sin migración.** Decisiones del PO: las canceladas se quedan como están (atenuadas, tachadas, sin contar) y el filtro vive
  solo en la URL (la persistencia se decide con CIT-16 "Mis citas").
- **Revisión PO**: B-1 "Libre" y "Nadie atiende" se calculan solo con los barberos activos mostrados (`attending`); con solo
  inactivos mostrados no se marca nada (prueba de integración que falla sin la corrección). N-1 un día "Nadie atiende" con citas no
  canceladas muestra la insignia de aviso "Nadie atiende · revisa {n} citas". N-2 la rejilla de 7 columnas empieza en `lg`.
  N-3 `aria-current="date"` va en el enlace del día y su `aria-label` incluye "Hoy". N-4 (prueba manual en un celular) pendiente.

### Notas de INC-14 ("Mis citas" y vincular una visita sin registro a un cliente; CIT-16, CIT-17)

**Parte A: CIT-16 "Mis citas"**
- **Modelo**: `professionals.membership_id` (anulable) con **FK compuesta** `(membership_id, business_id)` →
  `business_memberships(id, business_id)` (nuevo `@@unique([id, businessId])`): la BD impide apuntar a la membresía de otro negocio.
  Se vincula la **membresía** y no el `userId`: es lo que es "del mismo negocio" y lo que se revoca. Como mucho un barbero por
  membresía (= por usuario y negocio): índice único parcial `professionals_membership_unique`. Migración
  `20261226000000_professional_membership`, aditiva (columna anulable, índices, FK y trigger; nadie queda vinculado). La RLS de
  ambas tablas ya estaba forzada.
- **Revocar rompe el vínculo** (caso borde del PO: el barbero sigue existiendo): trigger `business_memberships_unlink_professional`
  (status deja de ser ACTIVE, por cualquier camino) y FK `ON DELETE SET NULL ("membership_id")` (PG15+) si se borra la membresía,
  p. ej. al borrar el usuario. Prisma declara `NoAction` porque no expresa SET NULL de una sola columna en una FK compuesta (nota
  de §2.2). `revokeMember` anota `unlinkedProfessionalId` en la auditoría. Reactivar la membresía **no** restaura el vínculo.
- **Editar el barbero** (`updateProfessional`, `schedule:manage` = OWNER/MANAGER/super admin): select "Usuario del equipo" con los
  miembros activos ("Sin vincular" = quitar). Campo ausente = no se toca. Valida membresía activa del negocio bloqueándola
  `FOR SHARE` (una revocación concurrente espera y su trigger limpia después); otro negocio → NOT_FOUND; ya usada → CONFLICT.
  Auditoría `professional.linked` / `professional.unlinked` con ids (sin nombres ni correos).
- **Agenda** (día y semana): atajo "Mis citas" en el filtro de INC-12 para quien tiene un barbero **activo** vinculado.
  **Decisión: un EMPLOYEE vinculado abre en "Mis citas" por defecto; OWNER y MANAGER abren en "Todos"** (organizan el negocio),
  con el atajo a un toque. Es un filtro, no un permiso: "Todos" o cualquier barbero siguen disponibles. Para no reabrir en
  "Mis citas", "Todos" lleva `barbero=todos` (y el formulario sin casillas también, con un campo oculto); la navegación lo
  conserva. **Persistencia: solo la URL** (sin cookie ni preferencia): el valor por defecto ya cubre al barbero, y en el equipo
  compartido de recepción (sin vínculo) se sigue viendo a todos. Reglas puras en `barbershop/links.ts`.
- **Inicio del panel**: botón "Mis citas de hoy (n)" en la tarjeta "Hoy en la agenda" (una consulta `count` extra) que abre la agenda
  filtrada.

**Parte B: CIT-17 vincular una visita a un cliente**
- **Dónde**: detalle de la cita, tarjeta "Vincular a un cliente" con el buscador existente (`searchAgendaCustomers`: nombre,
  teléfono o correo; solo del negocio; sin anonimizados), en modo "solo registrados". Elegir + "Vincular visita" (dos pasos
  deliberados). Permisos: `appointment:manage` + `customer:read` (EMPLOYEE, MANAGER, OWNER; no el super admin).
- **Elegible** (`linkCustomerProblem`, pura): COMPLETED, sin asistencia anulada, sin perfil (invitado o llegada sin cita) y con
  inicio hace **como mucho 30 días** (borde incluido; aprobado por el PO). Vincular **sí cambia** los segmentos e indicadores del
  día de la visita, aunque sea de un mes ya cerrado (pasa de anónima a cliente; el total no cambia): la ventana solo acota cuánto
  hacia atrás. Fuera de ventana el detalle lo explica.
- **Servicio** `linkAppointmentCustomer`: cita bloqueada `FOR UPDATE`; perfil anonimizado o de otro negocio → NOT_FOUND; cita de
  otro negocio → NOT_FOUND; mismo cliente dos veces = sin cambios; otro cliente → PRECONDITION_FAILED.
- **Datos del invitado: se borran** (`guest_name`, `guest_phone` → NULL). Minimización: la identidad está en el perfil y el
  teléfono era operativo. Además lo exige el CHECK de identidad única de la cita. No se puede deshacer (la UI lo avisa).
- **Historial**: `UPDATED` con `{ customerChanged: true, notesChanged: false, linked: true }` (se muestra "Vinculada a un cliente").
  Se reusa `UPDATED` a propósito: la regla de INC-13 (`lastReminderState`) marca un recordatorio abierto antes como
  `CUSTOMER_CHANGED`, que es correcto (el destinatario cambió). Probado. Auditoría `appointment.customer_linked` con
  `{ profileId, isWalkIn, guestPhoneCleared }` (N-2: solo ids; sin nombres, teléfonos ni correos).
- **Visitas**: `customer_visits` y `customer_visit_days` leen el perfil de la cita, así que la visita pasa a contar en la ficha,
  en los segmentos y en los indicadores (`customerDays` +1, `anonymous` −1, total igual). Probado.
- **Sellos: vincular nunca sella**, tampoco en AUTO. El estado `NOT_APPLICABLE/GUEST` del invitado vuelve a `NONE`. Si la visita es
  **de hoy** (día local del negocio) y el modo no es OFF, el detalle ofrece el "Dar sello" existente (`stampAppointment` →
  `addStampTx` con la clave `appt_<id>`: como mucho un sello, idempotente, límite diario y wallets como siempre). Si es de otro día,
  sin sello y la UI lo explica antes y después de vincular (regla B-1 de INC-05).
- **"Decisión 1" (README: el sello del invitado cuando se registra)**: **aprobada por el PO en la revisión de INC-14 y cerrada**: **el sello de la visita del invitado se da solo
  si se vincula el mismo día de la visita, y con un toque explícito ("Dar sello")**; después de ese día no hay sello automático
  ni ofrecido. Si el negocio quiere compensarlo, el OWNER/MANAGER usa el ajuste manual de sellos (auditado).
- **Revisión PO** (aprobado sin bloqueantes; 30 días, "Todos" para OWNER/MANAGER, sin deshacer el vínculo y sin restaurarlo al
  reactivar la membresía: aprobados). N-1: el aviso "No se puede deshacer" es un `Alert` de advertencia justo encima del botón, que
  dice "Vincular visita a {nombre}" (deshabilitado hasta elegir) y menciona editar las notas si tienen datos del invitado (N-3).
  N-2: `profileId` en la auditoría. N-5: corregidos el comentario de la ventana y esta nota. N-4 (lista de visitas sin cliente)
  queda para P2.
- **Pruebas**: `tests/unit/barbershop-links.test.ts` (filtro por defecto, `todos`, ventana, elegibilidad, estado del sello) y
  `tests/integration/barbershop-links.test.ts` (FK compuesta, único, revocar y borrar la membresía, permisos, "Mis citas" en día y
  semana, inicio del panel, vincular: datos del invitado, ningún sello, "Dar sello" idempotente, otro día sin sello, AUTO, ventana,
  anulada, anonimizado, otro negocio, auditoría sin datos personales, visitas, segmentos, indicadores y el recordatorio de INC-13).
