# MiClubCR — Progreso

Última actualización: 2026-12-30 · Rama: `fix/rendimiento-reportes`

## Funcionalidades terminadas

Todo lo siguiente está implementado, conectado a PostgreSQL real y cubierto por pruebas
(ver "Pruebas ejecutadas"). Diseño y decisiones: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Base y seguridad**
- Monolito modular Next.js 16 + PostgreSQL + Prisma 7.
- Multi-tenant con Row Level Security (`FORCE`) en todas las tablas de negocio, FKs compuestas
  `(id, business_id)` que impiden mezclar negocios, y un rol de base de datos sin superusuario ni BYPASSRLS.
- RBAC en el backend (SUPER_ADMIN, OWNER, MANAGER, EMPLOYEE, CUSTOMER). Recursos ajenos → `NOT_FOUND` (IDOR).
- Sesiones opacas en BD (`HttpOnly`, `Secure`, `__Host-` en producción), Argon2id, magic links de un solo uso
  consumidos por POST, sesiones de cliente no verificadas que se revocan al probar la propiedad del correo.
- CSRF (verificación de Origin en Server Actions), CSP con nonce, HSTS y demás cabeceras, límites de tasa
  en PostgreSQL, validación Zod en todas las entradas, subida de imágenes con verificación de bytes
  mágicos, re-codificación a PNG, sin SVG y 2 MB máx.
- Auditoría de acciones sensibles; logs JSON con redacción de datos sensibles.

**Super admin** (`/admin`): alta, edición, suspensión, reactivación, archivo y purga de negocios (con periodo de
retención); invitación del propietario; usuarios (estado, rol, restablecer acceso); estadísticas
globales; auditoría; configuración general, de marca, de seguridad y estado de integraciones.

**Panel del negocio** (`/panel/[slug]`): dashboard, escáner QR para sellar o canjear, programas
(con estrategias RESET_CYCLE o NEW_CARD, límites diarios, tiempo mínimo entre sellos, vencimientos), clientes
(detalle, ajuste manual con motivo, exportación de datos, anonimización), tarjetas, equipo
(invitaciones y roles), reportes con gráficos y vista de tabla, QR imprimible, actividad y configuración
(logo e icono).

**Cliente**: del QR del negocio a la tarjeta sin contraseña (`/n/[slug]`), tarjetas con código QR, acceso por
enlace mágico.

**Sellos y recompensas**: bloqueo de la tarjeta (`FOR UPDATE`), claves de idempotencia, libro mayor
`stamp_transactions`, canje atómico.

**Wallets** (implementado; **sin verificar con credenciales reales**, ver Bloqueos): pases firmados de Apple
Wallet con el servicio web de PassKit y APNs; clase, objeto y enlace "Guardar" de Google Wallet. Sincronización
por transactional outbox con un worker con reintentos, backoff y estado `DEAD`. Detalle: [docs/WALLETS.md](docs/WALLETS.md).

**DevOps**: migraciones, seed de desarrollo, CLI `admin:create`, `GET /api/health`, Dockerfile multi-etapa,
`docker-compose.yml` (postgres, migrate, web, worker, mailpit), CI en GitHub Actions. Ver
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

**Pruebas con túnel**: `npm run tunnel` / `npm run tunnel:dev` exponen la app local con una URL pública de Cloudflare
(verificado: login del propietario, enlace del QR y registro de cliente a través del túnel). Ver
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#0-pruebas-rápidas-app-local--túnel-de-cloudflare).

**i18n**: interfaz en español con todos los textos en `src/i18n/es.ts` y formato de fechas y números por locale.

## Suscripción: prueba gratuita + pago anual (rama `feature/suscripcion-demo`)

- **Modelo**: `businesses.trial_ends_at` y `businesses.paid_until` (timestamptz, NULL). Acceso mientras
  `now < max(trial_ends_at, paid_until)`. Regla pura en `src/server/modules/businesses/subscription.ts`
  (`subscriptionState` → TRIAL / ACTIVE / EXPIRED, `endsAt`, `daysLeft`, `everPaid`).
- **Migración** `20261219000000_subscription_trial`: añade las columnas y hace un backfill aprobado: todo negocio
  existente sin datos de suscripción queda con `paid_until = now() + 1 año` (no destructivo; activa
  `app.bypass_rls` porque `businesses` tiene RLS forzado).
- **Configuración global** (`/admin/configuracion`, sección `subscription`): días de prueba por defecto (0–365,
  por defecto 30) e instrucciones de pago (texto plano, máx. 1000, se muestran escapadas y con saltos de línea).
  Los negocios creados por el admin reciben `trial_ends_at = now + días`.
- **Super admin** (`/admin/negocios/[id]`): ve el estado, fija o extiende el fin de la prueba (fecha en la zona del
  negocio; dura hasta el final de ese día; máximo 3 años hacia adelante) y "Registrar pago anual"
  (`paid_until = max(now, paid_until) + 1 año`, con fila bloqueada `FOR UPDATE`, nota opcional). Todo auditado
  (`business.trial_set`, `business.payment_registered`); solo SUPER_ADMIN.
- **Bloqueo**: `rbac.can/assertPermission` rechaza al personal (OWNER/MANAGER/EMPLOYEE) de un negocio ACTIVE con la
  suscripción vencida con el código `SUBSCRIPTION_EXPIRED` (HTTP 402). Las fechas viajan en la membresía que ya
  carga `resolveStaffActor` (sin consultas extra). El SUPER_ADMIN nunca se bloquea. Suspendido/archivado sigue
  respondiendo FORBIDDEN. En la UI, el layout de `/panel/[slug]` muestra solo la pantalla de pago y
  `requireBusiness` redirige las páginas y acciones a `/panel/[slug]/suscripcion`.
- **Clientes**: `/n/[slug]`, mis-tarjetas y wallet siguen funcionando, y **el registro público queda abierto**
  aunque el negocio esté vencido, para que no pierda clientes mientras paga.
- **Aviso**: con ≤ 7 días de prueba, OWNER y MANAGER ven un aviso no bloqueante que enlaza a `/panel/[slug]/suscripcion`.
- **Limitaciones**: el pago se registra a mano (no hay pasarela ni facturas). La nota del pago solo queda en
  la auditoría. No hay aviso por correo antes del vencimiento. No hay entrada fija en la navegación hacia
  "Suscripción" (solo el aviso y la URL). Las fechas del panel se muestran en la zona horaria del servidor.

## En progreso: Barbería (citas) y Promociones por WhatsApp

Rama `feature/barberia-citas-promociones`. Producto: [docs/modules/PO-citas-promociones.md](docs/modules/PO-citas-promociones.md).
Diseño técnico: [docs/modules/DEV-citas-promociones.md](docs/modules/DEV-citas-promociones.md).

| Incremento | Estado |
|---|---|
| INC-01 Catálogo de barbería | ✅ Hecho (PO: aprobado con observaciones) |
| INC-02 Horarios, días libres y disponibilidad | ✅ Implementado (rama `feature/barberia-horarios`, pendiente de PR y revisión del PO) |
| INC-03 Agenda del día | ✅ Implementado (rama `feature/barberia-agenda`, pendiente de PR y revisión del PO) |
| INC-04 Estados, asistencias y visitas | ✅ Implementado (rama `feature/barberia-asistencias`, pendiente de PR y revisión del PO) |
| INC-05 Sello al completar la cita + visitas por día | ✅ Implementado (rama `feature/barberia-sello-citas`, sin commit, pendiente de PR y revisión del PO) |
| INC-06 Dashboard de citas (indicadores) | ✅ Implementado (rama `feature/barberia-dashboard`, sin commit, pendiente de PR y revisión del PO) |
| INC-07 Consentimiento WhatsApp (E.164, libro de consentimiento, alta, portal, baja, anonimización) | ✅ Implementado (rama `feature/consentimiento-whatsapp`, sin commit, pendiente de PR, revisión del PO y **revisión legal**) |
| INC-09 Segmentos con conteo de contactables + lista "no contactar" | ✅ Aprobado por el PO |
| INC-10 Compositor de mensajes, variables y vista previa (borradores de campaña) | ✅ Aprobado por el PO |
| INC-11 Envío manual asistido (wa.me): preparar, abrir, "Lo envié", saltar, deshacer, límite de frecuencia real y deduplicación | ✅ Implementado (rama `feature/envio-whatsapp`, sin commit, en revisión del PO) |
| INC-13 Recordatorio de cita por wa.me (CIT-18): texto fijo de servicio, sin consentimiento de marketing, bloquea "no contactar", evento `REMINDER_OPENED` | ✅ Implementado (rama `feature/recordatorio-cita`, sin commit, en revisión del PO) |
| INC-14 "Mis citas" (barbero ↔ membresía, EMPLOYEE abre en lo suyo) y vincular una visita sin registro a un cliente (30 días, sin sello automático) | ✅ Implementado (rama `feature/mis-citas`, sin commit, en revisión del PO; migración `20261226000000_professional_membership`) |
| INC-08 (promociones) | ✅ Aprobado; INC-12 en adelante pendiente |

> **Pendiente: revisión legal del texto de consentimiento (Ley 8968).** El texto de la casilla de WhatsApp
> (`es.consent.whatsappText`, versión `wa-2026-12-v2`) y el texto "novedades" no tienen revisión legal. Si cambia una palabra,
> subir la versión. No lanzar campañas (módulo 2) sin esa revisión.

**INC-01** (migración aditiva `20261214000000_barbershop_catalog`):
- Activación: `business_settings.appointments_enabled` (anulable). `null` = activo solo si la categoría es Barbería;
  `true`/`false` = anulación que solo fija el super admin (ficha del negocio en `/admin/negocios/[id]`).
  Regla pura `isAppointmentsEnabled` en `src/server/modules/barbershop/domain.ts`. Con el módulo apagado, los servicios responden `NOT_FOUND`
  y el menú no muestra "Barbería".
- Tablas `professionals` (barberos: nombre, activo, orden) y `catalog_services` (nombre, descripción, duración 5–480 min en múltiplos de 5,
  precio en centavos ≥ 0, activo, orden), con RLS `FORCE`, CHECKs y nombre de servicio único por negocio (sin distinguir mayúsculas).
  No se borran: se desactivan.
- Permisos nuevos: `appointment:read` (propietario, administrador, empleado, super admin) y `schedule:manage` (propietario, administrador, super admin).
- UI: `/panel/[slug]/barberia` (listas, alta, edición, activar/desactivar; precios con la moneda del negocio, ₡ para CRC vía `formatMoney`).
- Pruebas: `tests/unit/barbershop-domain.test.ts`, matriz en `tests/unit/rbac.test.ts`, `tests/integration/barbershop.test.ts`
  (CRUD, auditoría, FORBIDDEN para empleado, NOT_FOUND entre negocios y con el módulo apagado, anulación del super admin, CHECKs y RLS).
- Sin verificar a mano en el navegador; cubierto por pruebas de servicio, typecheck y build.

**INC-02** (migración aditiva `20261215000000_barbershop_schedules`):
- Tablas `professional_schedules` (turnos semanales: `weekday` 0 = domingo … 6 = sábado, `start_minute`/`end_minute` en minutos
  locales de la zona del negocio, fin exclusivo, múltiplos de 5; varios turnos por día) y `professional_time_off`
  (intervalo `[starts_at, ends_at)` en UTC, motivo opcional). FK compuesta al barbero, RLS `FORCE`, CHECKs.
- El no-solapamiento de turnos lo valida el servicio, que bloquea la fila del barbero y reemplaza el horario completo en una transacción
  (sin `btree_gist` todavía; llega con las citas en INC-03).
- Reglas puras en `src/server/modules/barbershop/scheduling.ts`: conversión hora local ↔ UTC solo con `Intl` (sin dependencias; hora
  inexistente avanza, hora repetida toma la primera) y `availableSlots()` (turno completo, sin días libres ni ocupación, sin pasado, paso de 15 min).
- Servicio `scheduling-service.ts`: `getProfessionalSchedule`, `replaceWeeklySchedule`, `addTimeOff`, `removeTimeOff`, `getAvailability`
  (`busy` vacío hasta INC-03). Barbero o servicio inexistente u otro negocio → `NOT_FOUND`; inactivo → sin horarios con motivo.
- UI: `/panel/[slug]/barberia/[professionalId]` (editor semanal, días libres y vista previa de disponibilidad), enlace "Horario" en Barbería.
- Pruebas: `tests/unit/barbershop-scheduling.test.ts` (Costa Rica, Nueva York en ambos cambios de hora, turnos partidos, días libres,
  bordes, paso, pasado, duración mayor al turno) y `tests/integration/barbershop-schedule.test.ts`.
- Sin verificar a mano en el navegador.

**INC-03** (migración aditiva `20261216000000_barbershop_appointments`; requiere la extensión `btree_gist`, ver DEPLOYMENT.md):
- Tabla `appointments`: barbero y servicio (FK compuestas), cliente registrado (`profile_id`) **o** cliente sin registro
  (`guest_name` + `guest_phone` opcional, sin crear perfil), `starts_at`/`ends_at` en UTC, copia de nombre, duración y precio del
  servicio, estado, notas (≤ 500), cancelación con motivo, creador. RLS `FORCE` y CHECKs (identidad exactamente una, fin > inicio
  y coherente con la duración, teléfono, longitudes, cancelación coherente con el estado).
- Sin doble reserva: `EXCLUDE USING gist` por barbero y rango de tiempo sobre citas pendientes o confirmadas. Si dos reservas
  compiten, una gana y la otra recibe CONFLICT (probado con 5 en paralelo).
- Reglas puras en `barbershop/appointments.ts` (transiciones, ventana de 60 días). Servicio `barbershop/agenda-service.ts`:
  crear, editar notas y cliente, reprogramar (vuelve a pendiente), confirmar, cancelar con motivo, agenda del día en la zona del
  negocio, horarios para reservar ("cualquiera" o un barbero) y búsqueda de clientes. Todo auditado.
- Permiso `appointment:manage` (propietario, administrador, empleado). La disponibilidad descuenta las citas activas.
- Observaciones del PO: nombres de barbero activos únicos (sin distinguir mayúsculas); avisos de citas próximas afectadas al
  desactivar barbero o servicio, agregar día libre o cambiar horario (no bloquean; toast con enlace a la agenda).
- UI: `/panel/[slug]/agenda` (día con anterior/siguiente/hoy, filtro por barbero, citas por barbero con estado, confirmar y
  cancelar), `/agenda/nueva` (servicio → barbero o cualquiera → fecha → hora → cliente o sin registro → notas) y
  `/agenda/[appointmentId]` (reprogramar y editar notas/cliente). "Agenda" en el menú y en la barra inferior del celular,
  que ahora tiene "Más" con el menú completo (B-1 del PO; regla pura `mobileNavItems` en `src/components/shell/nav-items.ts`).
- Pruebas: `tests/unit/barbershop-appointments.test.ts`, `tests/integration/barbershop-agenda.test.ts` y un caso nuevo en
  `pg-concurrency.test.ts`.
- Sin verificar a mano en el navegador. Sin vista semanal.

**INC-04** (migración aditiva `20261217000000_barbershop_attendance`):
- Completar (desde 30 min antes del inicio hasta el fin de ese día en la zona del negocio), "No asistió" (desde inicio + 15 min,
  sin penalización), llegó tarde (de "No asistió" a atendida solo el mismo día). Reglas puras en `barbershop/appointments.ts`.
- Llegada sin cita: cita atendida que empieza ahora, sin exigir hueco ni horario; cliente opcional.
- Anular una asistencia marcada por error: propietario o administrador, dentro de 24 h (permiso `attendance:void`). La cita sigue
  atendida y deja de contar como visita.
- Historial de la cita en `appointment_events` (solo inserción: un trigger rechaza UPDATE y DELETE), visible en el detalle.
- Pantalla desactualizada: las acciones envían el estado y la hora que se mostraban; si cambiaron, "La cita cambió, recarga la agenda".
- Un horario atendido o con ausencia ya no se puede reservar (el servicio bloquea al barbero y lo comprueba).
- Visitas: vista SQL `customer_visits` (citas atendidas con perfil + sellos sin cita, con RLS); total y última visita en la ficha del
  cliente cuando el módulo está activo. Los invitados no cuentan.
- Cita rápida: fichas para servicio y barbero, "Ya confirmó" (marcada por defecto), botón fijo al pie en el celular.
- Sin sellos todavía: el gancho `afterAttendanceRecorded` queda listo para INC-05.
- Pruebas: matriz y ventanas en `tests/unit/barbershop-appointments.test.ts`; `tests/integration/barbershop-attendance.test.ts`;
  casos nuevos en `pg-concurrency.test.ts` y `rbac.test.ts`.
- Sin verificar a mano en el navegador.

**INC-05** (migración aditiva `20261218000000_appointment_stamps`):
- Un solo sistema de puntos: `addStamp` se partió en `addStampTx(tx, actor, businessId, {cardId, idempotencyKey}, ctx, {onDenial})`
  sin cambiar su comportamiento (`loyalty.test.ts` sin cambios y en verde). El sello de una cita usa la clave fija
  `appt_<uuid sin guiones>`: un sello por cita, siempre, aun con dos clics o dos dispositivos.
- `business_settings`: `appointment_stamp_mode` (OFF / OFFER / AUTO, por defecto OFFER), `appointment_program_id` (FK compuesta al
  programa del mismo negocio; vacío = el único programa activo) y `appointment_auto_issue_card` (por defecto no). Se configura en
  Barbería ("Sello por cita"), solo propietario o administrador (`business:update`).
- `appointments`: `stamp_status` (NONE / GRANTED / DENIED / NOT_APPLICABLE), `stamp_denial_reason`, `stamp_transaction_id` (sin FK),
  `stamp_attempted_at`, con CHECK de coherencia. Una negación (enfriamiento, máximo diario, recompensa pendiente, programa o tarjeta
  inactivos, sin tarjeta, varios programas sin elegir) no deshace la asistencia: queda DENIED y se reintenta con "Dar sello".
- AUTO sella dentro de la transacción de completar o de la llegada sin cita (gancho `afterAttendanceRecorded`). OFFER muestra
  "Dar sello" en la agenda y en el detalle. Orden de bloqueo: cita → programa (solo al emitir tarjeta) → tarjeta. El outbox de
  wallets se escribe en la misma transacción (lo hace `addStampTx`).
- Visitas por día (condición del PO): vista `customer_visit_days` (fecha local del negocio, `has_appointment`); las citas cuentan
  por `starts_at`. Ficha del cliente: "{n} días con cita · {m} días solo con sello", y "Última visita" en la zona del negocio.
- Anular asistencia: motivo obligatorio; el diálogo y el detalle dicen si la cita sumó un sello `appt_` y enlazan a la ficha del
  cliente (ajuste manual). No se revierte solo.
- Caja (escanear): aviso suave si el cliente ya recibió hoy el sello de una cita. No bloquea.
- B-1 (revisión PO INC-05): el sello de una cita (AUTO, "Dar sello" o reintento) solo se da el día local de la cita
  (`isAppointmentStampDay`); fuera de ese día, PRECONDITION_FAILED y la agenda muestra el motivo en lugar del botón.
- Pruebas: `tests/unit/barbershop-appointment-stamps.test.ts`, `tests/integration/barbershop-appointment-stamps.test.ts`.
- Sin verificar a mano en el navegador.

**INC-06** (sin migración):
- `barbershop/stats.ts` (puro: rango ≤ 92 días, tasa de no asistencia con muestra mínima 5, minutos disponibles = turnos − días
  libres por día local, ocupación) y `barbershop/stats-service.ts`: `getAppointmentStats` (`appointment:read`, módulo activo; rango de
  días locales, hoy por defecto; barbero opcional) y `getAgendaTodaySummary` (null si no aplica). Agregados SQL bajo RLS.
- Definiciones: citas por día local de `starts_at`; Atendidas sin asistencias anuladas; Visitas = días de `customer_visit_days` +
  atendidas sin cliente registrado; recurrentes = clientes con visitas en ≥ 2 días del rango; ocupación = min de PENDING/CONFIRMED/
  COMPLETED ÷ min de turno menos días libres; ingreso estimado = precio copiado en las atendidas (precio de lista).
- UI: tarjeta "Hoy en la agenda" en el inicio (si el módulo está activo) y `/panel/[slug]/agenda/indicadores` (rango, barbero,
  KPIs, citas atendidas por día, tabla por barbero, servicios más atendidos), enlazada desde la agenda. También para EMPLOYEE.
- Revisión PO: B-1 los ingresos (`estimatedRevenueCents`, `revenueCents` por servicio) solo se devuelven con `report:read`
  (OWNER, MANAGER); N-1 recurrentes = null ("—") con rangos de menos de 14 días; N-2 la ocupación no cuenta las anuladas.
- Pruebas: `tests/unit/barbershop-stats.test.ts`, `tests/integration/barbershop-stats.test.ts`, casos en `pg-concurrency.test.ts`;
  E2E `tests/e2e/barbershop.spec.ts`. El E2E necesita un servidor sin `SMTP_URL` (el buzón `.data/dev-mail` solo se llena así).
- Sin verificar a mano en el navegador.

**INC-07** (migración aditiva `20261220000000_whatsapp_consent`):
- `customer_business_profiles.phone_e164` (CHECK E.164, índice `(business_id, phone_e164)`); `phone` se conserva tal cual.
  `messaging/phone.ts` `normalizePhone(raw, país del negocio)`: CR 8 dígitos (5/6/7/8 móvil, 2/4 fijo = "WhatsApp poco probable"),
  tolera espacios, guiones, puntos, paréntesis, `+506`, `00506` y `506`; otros países solo E.164. Backfill en SQL dentro de la
  migración (idempotente, misma regla; una prueba lo compara con `normalizePhone`).
- `consent_records`: libro de solo inserción (canal GENERAL|WHATSAPP, GRANTED|WITHDRAWN, origen SIGNUP_FORM|CUSTOMER_PORTAL|STAFF|
  MIGRATION|ANONYMIZATION|PHONE_CHANGED, número consentido, versión del texto, nota, actor, IP, `seq` para desempatar). FK compuesta
  al perfil, RLS FORZADO, trigger que rechaza UPDATE/DELETE salvo la cascada al purgar el negocio, CHECKs (el personal solo registra
  bajas, un alta WhatsApp exige número y versión). Backfill: `marketing_opt_in = true` → GENERAL GRANTED (MIGRATION), **no** WhatsApp.
- `messaging/consent-domain.ts` (puro): `currentConsent`, `whatsAppContactability`/`isWhatsAppContactable` (consentimiento vigente,
  `phone_e164` igual al número consentido, sin anonimizar). `messaging/consent.ts`: un único `recordConsentTx` (mantiene
  `marketingOptIn` sincronizado con GENERAL y audita `consent.granted|withdrawn` sin teléfono).
- Alta pública: casilla WhatsApp separada y desmarcada con texto versionado; con la casilla, el teléfono es obligatorio (CA-PRO-11) y
  debe normalizarse. Los consentimientos solo se registran con sesión de confianza (cliente nuevo o su propia sesión); con un correo
  existente sin sesión se ignoran las casillas (antes el perfil nuevo copiaba `marketingOptIn`). Volver a registrarse con otro
  teléfono registra WITHDRAWN `PHONE_CHANGED` (PRO-RN-24).
- "Mis tarjetas": estado por negocio, "Dejar de recibir" (un toque, efecto inmediato) y "Aceptar" con el número.
- Panel (ficha del cliente): estado e historial (`consent:read`, OWNER y MANAGER) y "Registrar baja de WhatsApp" con nota
  (`consent:withdraw`, también EMPLOYEE). El personal no puede dar altas (D5, también bloqueado por CHECK).
- Anonimizar registra WITHDRAWN (ANONYMIZATION) en ambos canales y borra `phone_e164`; la exportación incluye `phoneE164` y `consents`.
- Pruebas: `tests/unit/messaging-phone.test.ts`, `tests/unit/messaging-consent.test.ts`, `tests/unit/rbac.test.ts`,
  `tests/integration/whatsapp-consent.test.ts` (24). Sin E2E en este incremento. Sin verificar a mano en el navegador.
- Revisión PO (aprobado con observaciones): **B-1** migración `20261220000100_consent_redaction`: columna `redacted_at`; al
  anonimizar se ponen en NULL `phone_e164`, `ip` y `note` de todas las filas del perfil. El trigger admite solo ese UPDATE (perfil
  ya anonimizado, fila sin redactar, el resto de columnas idénticas); no usa una variable de sesión porque cualquier código con el rol
  de la app podría fijarla. `actor_id` se conserva (seudónimo; el perfil ya enlaza al cliente). **B-2** texto `wa-2026-12-v2`
  (quién, qué, canal y número, "como máximo 2 mensajes al mes" —INC-11 debe cumplirlo—, baja por BAJA o Mis tarjetas, enlace a
  `/legal/privacidad`). **N-1** si marcó WhatsApp sin sesión propia, la confirmación dice que acepte en Mis tarjetas desde el enlace
  del correo. **N-2** textos del cliente en "tú" como el resto de la app (CA-PRO-11 pasa a "Indica tu número…").
- Fuera de alcance: exclusión "no contactar" (`ContactExclusion`), límites de frecuencia (INC-11), consentimiento verbal (P1).

## Pruebas ejecutadas

| Suite | Resultado | Cubre |
|---|---|---|
| `npm test` (Vitest, PostgreSQL real) | **371/371** ✅ (31 archivos, 2026-12-14, INC-07 + revisión PO, pool por defecto `forks`) | ver abajo |
| `npm run test:e2e` (Playwright, Pixel 7) | **2/2** ✅ (~50 s, 2026-12-14) | flujo completo + barbería (`barbershop.spec.ts`: cita → completar → dar sello → +1 sello) |
| `npm run lint` · `npm run typecheck` | ✅ sin errores | |
| `npm run build` (sin BD accesible) | ✅ | |
| `npm audit` | 0 vulnerabilidades | |

- **Unitarias** (`tests/unit`): reglas de sellos (vencimiento, estado del programa, recompensa pendiente,
  tiempo mínimo entre sellos, máximo diario, ajustes) y matriz RBAC (NOT_FOUND vs FORBIDDEN, negocio suspendido,
  super admin sin caja), contraste de colores, opciones de país/zona horaria/moneda (Costa Rica por defecto,
  todas válidas para el esquema del negocio) un chequeo de tipos que impide pasar `encType`/`method` a `ActionForm` y la elección del botón de wallet
  según el celular (iPhone → Apple, Android → Google, nunca un wallet sin credenciales) y el script del túnel
  (URL de cloudflared, conexión registrada, chequeos previos de SMTP y build).
- **Integración** (`tests/integration`):
  - RLS: rol sin privilegios, falla cerrado y no permite escribir en otro negocio; reloj UTC.
  - Correos en pantalla con `<Email>`: el HTML no contiene el correo completo, para que Cloudflare no lo
    reescriba y rompa la hidratación (verificado a través del túnel); una prueba impide `{x.email}` suelto en JSX.
  - Consultas en serie dentro de transacciones: ninguna consulta se superpone en la conexión de pg
    (tarjeta del cliente, panel, reportes, administración). Requiere `relationJoins` en Prisma.
  - Aislamiento: IDOR al sellar o canjear, búsqueda por QR ajeno, `businessId` falsificado, FKs compuestas,
    permisos de empleado, negocio suspendido.
  - Sellos: concurrencia (8 sellos en paralelo, solo se aceptan los que caben), doble clic idempotente,
    canje atómico (2 simultáneos, 1 gana), NEW_CARD, tiempo mínimo entre sellos, ajustes, trazabilidad.
  - Wallets: pase firmado, servicio web de PassKit, outbox (éxito, reintento, DEAD, error permanente,
    tokens inválidos).
- **E2E** (`tests/e2e/full-flow.spec.ts`), en un solo recorrido:
  1. El super admin crea un negocio.
  2. El propietario acepta la invitación.
  3. Crea un programa.
  4. Invita a un empleado.
  5. Un cliente se une desde el enlace público y recibe su tarjeta.
  6. El empleado sella hasta completar la tarjeta.
  7. El empleado canjea y el cliente ve su progreso.

  Los correos se leen del buzón de desarrollo.

No ejecutado aquí: `docker compose up --build` (no hay Docker en este equipo) ni el workflow de CI
(se ejecutará al abrir el PR).

## Enlace para agendar (2026-12-15)

- El módulo de citas se activa solo en barberías, salones de belleza y lavacarros. Los textos son neutros ("profesional", "Servicios y horarios").
- Cada negocio puede crear un enlace secreto `/agendar/<código>` en "Servicios y horarios" (propietario o administrador). El cliente agenda sin cuenta
  y la cita entra **por confirmar**, marcada "En línea".
- **Aislamiento:** el negocio sale solo del código (192 bits, único en la base) y lo demás corre en `withTenant`. Ninguna página pública ni
  "Mis tarjetas" muestra el enlace. Quien reciba el enlace reenviado sí puede agendar: cambiarlo invalida el anterior.
- Límites: 3 citas próximas por teléfono, 10 intentos por IP y hora, 6 por teléfono y día. No hay aviso por correo al negocio ni cancelación en línea.
- Correo fallido: crear un negocio o invitar ya no da error; se guarda y se avisa que el correo no salió. Recuperar acceso responde siempre igual.
- Migración `20261227000000_booking_link`: aplicarla antes de desplegar este código.

## Revisión de seguridad (2026-12-15)

Revisión enfocada del código (no una auditoría completa). Sin fugas entre negocios. Corregido:

- IP del visitante: ya no se toma la que escribe el navegador (`TRUSTED_PROXY_HOPS`); IPv6 se limita por /64.
- Login: 10 intentos por correo y conexión, y 100 por correo, cada 15 minutos. Antes cualquiera podía bloquear a otra persona con 10.
- Enlace para agendar: máximo 40 citas en línea por negocio y hora.
- Cliente con datos eliminados: el negocio ya no ve ni exporta su correo, y el registro público no revela la eliminación.
- Cambiar la contraseña anula los demás enlaces de recuperación.
- Cancelar o reemplazar una invitación exige poder asignar ese rol.

Desplegado en `preview` con `TRUSTED_PROXY_HOPS=4`: las IP inventadas ya no cuentan. En `production` falta definir esa variable.

Pendiente: base de datos en red privada; segundo factor para el super admin.

## Endurecimiento anti-DoS de rutas públicas (2026-12-26, rama `security/rate-limit-dos`)

Revisión de seguridad enfocada (no auditoría completa). La app ya estaba bien: RLS forzado, autorización en la
capa de servicio, Zod en toda entrada, cabeceras de seguridad completas (HSTS, X-Frame-Options DENY, CSP con nonce
por petición en `src/proxy.ts`), y rate limiting por IP/correo ya aplicado a login, recuperación, invitaciones,
agendado público, alta de tarjeta, canje y el servicio web de Apple. No se encontraron fugas entre negocios ni
endpoints sin autorizar. **No se ejecutó el agente Decepticon** (código de terceros que lanzaría ataques activos y
requiere sus propias llaves/infra): correrlo de forma autónoma no es seguro; hacerlo acompañado si se desea.

Agregado (todo con tope por IP no falsificable, cortando ANTES del trabajo caro; detalle en `docs/REVISION-SEGURIDAD-2026-12.md`):

- Helper común `ipRateLimited(req, prefijo, límite, ventana)` en `src/server/lib/rate-limit.ts`; el servicio web de
  Apple se refactorizó para usarlo (misma clave `apple-ws`).
- `/api/sites/[site]/icon` (render con sharp + consulta): 120/min por IP. Era el vector más fuerte (CPU) porque
  variando la query se puede saltar la caché del CDN.
- `/api/files/[...key]` (lectura de almacenamiento): 300/min por IP.
- `/api/webhooks/whatsapp/[businessId]` GET y POST: 600/min por IP (alto a propósito para no afectar a Meta),
  antes de la consulta y el descifrado del App Secret.
- `/api/wallet/apple/pass/[cardId]` y `/api/wallet/google/save/[cardId]` (firma de pases, cripto): 60/min por IP.

Tests nuevos en `tests/integration/security-review.test.ts` (5): cada ruta responde 429 al superar el tope.
`npm test` 797/797, lint, typecheck y build en verde.

Limpieza: quitadas 4 dependencias sin uso (`@radix-ui/react-{dropdown-menu,label,select,tabs}`; -17 paquetes). NO se
tocó `@aws-amplifygen3/adapter-nextjs` (lo usa el build de Amplify aunque no se importe) ni `tests/support/server-only-stub.ts`
(falso positivo de knip: es el alias de `server-only` en `vitest.config.ts`). Lista de exports/types sin usar para
podar a mano en el reporte.

Pendiente: definir `TRUSTED_PROXY_HOPS` en `production` (sin ella, cuenta la IP del borde, no la del visitante);
base de datos en red privada; segundo factor para el super admin; tarea programada que llame `/api/cron/whatsapp`
(con Amplify Pro). La verificación visual real de móvil/escritorio quedó pendiente de hacer en vivo (el código de
navegación y responsive se revisó y está correcto).

## Sitio web del negocio, fase 1 (2026-12-22, rama `feature/sitio-web`)

- El super admin activa el sitio web de un negocio, le pone dominio propio y plantilla, y edita su contenido
  (título, frase, sobre nosotros, servicios, horario, WhatsApp, Instagram, Facebook, ubicación). El negocio ve
  "Sitio web" en su menú con el dominio y la vista previa; no edita el contenido.
- Plantillas en `src/landing` (por ahora `clasica`). Secciones: fidelidad (el registro se hace en ClubCR) y agendar
  dentro del sitio (solo con módulo de citas, enlace para agendar y la sección encendidos).
- Dominio propio: `src/proxy.ts` reescribe los hosts que no son de la plataforma a `/sitio/<dominio>`. Vista previa
  en `/sitio/<slug>`. Nueva variable opcional `PLATFORM_HOSTS`.
- Migración `20261228000000_website`: aplicarla antes de desplegar este código.
- Sin verificar en Amplify con un dominio real (ver docs/DEPLOYMENT.md, sección 4c).
- Fase 2: fotos y galería, editor para el negocio, alta del dominio y verificación de DNS automáticas.

## Plantillas del sitio web (2026-12-23, rama `feature/plantillas-sitio-web`)

- Tres plantillas nuevas además de `clasica`: `barberia`, `spa` y `restaurante` (ver `src/landing/README.md`). Menú fijo,
  barra de acciones en el móvil, color de marca solo si se lee sobre el fondo, fuentes propias con `next/font`.
- Los servicios del sitio aceptan grupos (`# Entradas`); máximo 60 servicios. Sin migración: es parte del JSON del contenido.
- Probadas en local en móvil y escritorio (sin desborde horizontal, toques ≥ 44 px, sin errores en consola).

## Área del cliente, nombre del cliente, agenda y registro en el local (2026-12-23)

- Mis tarjetas sin el logo de la plataforma; "Volver al inicio" en Mis tarjetas y en el acceso (`fix/mis-tarjetas-volver`).
- Agenda: el botón "Ver" del filtro queda junto a la fecha. Sitio web: al agendar, la confirmación se lleva a la
  pantalla y recibe el foco (`fix/agenda-y-confirmacion`).
- Ficha del cliente: "Editar nombre" (permiso `customer:update`, OWNER y MANAGER). Solo cambia en este negocio,
  vuelve a sincronizar sus pases de Wallet y la auditoría no guarda el nombre (`feature/editar-nombre-cliente`).
- Nueva cita y visita sin cita: "Guardar como cliente" registra al cliente sin registro en el negocio (nombre, correo,
  teléfono opcional y la casilla "El cliente aceptó los términos y la política de privacidad"). Va en la misma
  transacción que la cita; queda auditado como `customer.registered_in_person` con quién lo registró. Si el correo ya
  es cliente del negocio, se usa su perfil. No da consentimientos de marketing ni envía correo; su tarjeta se emite con
  el sello de la cita (si el negocio lo tiene configurado) y entra a Mis tarjetas pidiendo el enlace con su correo
  (`feature/registrar-cliente-en-local`).

## Precio opcional en los servicios (2026-12-23, rama `fix/servicio-sin-precio`)

- El precio de un servicio es opcional (p. ej. una sesión de un paquete ya pagado). Sin precio no se muestra en la
  reserva pública, el sitio web, la agenda ni el catálogo, y la cita se guarda sin precio: no suma al ingreso estimado
  (en "servicios más pedidos" cuenta con ingreso 0).
- Migración `20261229000000_service_price_optional` (quita el NOT NULL de `catalog_services.price_cents` y
  `appointments.price_cents`). Hay que aplicarla en RDS antes de desplegar.

## Nombre ClubCR y servicio como lista en el panel (2026-12-23, rama `feature/clubcr`)

- La marca visible pasa de SelloClub a **ClubCR**: textos, logo (sello con "CR"), íconos (`icon.svg`, `apple-icon.png`,
  `favicon.ico`), asuntos de correo, términos, nombre del archivo `.pkpass` y valores por defecto (`platformName`,
  `EMAIL_FROM`). Los nombres internos se quedan: rol y base `selloclub*`, app y perfil de AWS `selloclub`, nombre del
  paquete, claves de `localStorage` y el admin del seed.
- Dominio previsto `miclubcr.com` (reemplaza a `clubcr.net` desde el 2026-12-25; se compra en Cloudflare), con un subdominio por cliente (`sirius.miclubcr.com`): ya funciona con el proxy actual;
  pasos en `docs/DEPLOYMENT.md` §4c y prueba en `tests/unit/website-domain.test.ts`.
- En el panel, el servicio de una cita o una visita sin cita se elige en una lista desplegable, como en la reserva pública.
- La página principal muestra también la agenda (sección "Agenda y citas" con un ejemplo del día) y su descripción la menciona.
- Pendiente fuera del código: cambiar el nombre guardado en Ajustes de la plataforma (si dice SelloClub) y `EMAIL_FROM`
  en Amplify.

## Formularios conservan lo escrito (2026-12-23, rama `fix/formularios-conservan-datos`)

- Con un error (por ejemplo un teléfono inválido al agendar), el formulario ya no borra lo escrito. React 19 vacía un
  `<form action={fn}>` al terminar la acción, salga bien o mal; `ActionForm` ahora envía desde `onSubmit` y solo vacía
  el formulario si salió bien (antes `resetOnSuccess`, que se quitó). Sin JS sigue enviando de forma nativa.
- `tests/e2e/booking-link.spec.ts` lo comprueba con un teléfono inválido.

## Agendar en el celular (2026-12-23, rama `fix/agendar-movil`)

- En la reserva pública (landing y enlace para agendar) el servicio es una lista desplegable en vez de fichas.
  El panel del negocio sigue con fichas.
- El campo de fecha ya no se sale del formulario: no se estiraba más allá de su contenedor y Safari de iPhone le daba un
  ancho mínimo propio. `tests/e2e/booking-link.spec.ts` revisa las dos cosas en el celular.

## Ícono de los sitios web (2026-12-23, rama `fix/favicon-sitio`)

- Cada sitio muestra el ícono del negocio en la pestaña y en la pantalla de inicio del iPhone: su **Icono** cuadrado si lo
  tiene, si no su logo (centrado, sin deformar) y, sin ninguno, su inicial sobre su color. Lo sirve `/api/sites/<sitio>/icon`.
- En un dominio propio, `/favicon.ico` también es el del negocio (antes era el de ClubCR y los demás íconos daban 404).
  El `favicon.ico` de la plataforma pasó a `public/` para que no se cuele en el `<head>` de los sitios.
- Sirius: sin la barra fija de abajo en el móvil (pedido del cliente), con ícono de calendario en "Agenda tu cita" y sin
  repetir "Clínica & Spa" debajo de su logo.

## Plantilla a la medida: Sirius (2026-12-23, rama `feature/plantilla-sirius`)

- Primera plantilla a la medida, `src/landing/custom/sirius`, con la identidad de sus publicaciones de Instagram (mármol, dorado,
  rosa palo). Se elige en Admin → negocio → Sitio web. Sin migración (el CHECK de la plantilla acepta cualquier id corto).
- Probada en local en móvil y escritorio (sin desborde horizontal ni errores en consola). Pendiente: subir su logo y cargar su
  contenido real en preview.

## Vista en teléfono y agenda (2026-12-23, rama `fix/movil-y-agenda`)

- Campos a 16 px con pantalla táctil: con 14 px, Safari de iPhone acercaba la página al tocarlos y la dejaba así. No se desactiva el zoom
  manual (accesibilidad).
- Sin zoom por doble toque (`touch-action: manipulation` en `html`); pellizcar para acercar sigue funcionando.
- Botones compactos (`size="sm"`) a 40 px en pantallas táctiles (32 px con ratón); casillas, "Ver como tabla" y el logo con zona táctil de 44 px.
- Las tarjetas, tablas y subidas de imagen ya no ensanchan la página en pantallas angostas. `tests/e2e/mobile.spec.ts` lo revisa a 360 px,
  junto con letra de campos ≥ 16 px y zona táctil ≥ 44 px de botones, enlaces-botón y casillas.
- Agenda: abre en la vista de **semana** por defecto; la vista de día es `?vista=dia`. Los enlaces a un día concreto (día de la semana,
  "Mis citas de hoy", después de agendar, volver desde una cita, aviso de citas afectadas) abren el día. Los enlaces viejos con
  `?vista=semana` siguen funcionando.

## Nombre MiClubCR (2026-12-25, rama `feature/miclubcr`)

- La marca visible pasa de ClubCR a **MiClubCR** (textos, logo, correos, términos, `.pkpass`) y el dominio es `miclubcr.com`.
- También cambian los nombres internos: base `miclubcr`, rol `miclubcr_app`, paquete, logs, CI, Docker, claves de `localStorage`
  y admin del seed (`admin@miclubcr.local`). Quien tenga una base local o de Docker con el nombre anterior debe renombrarla
  o crearla de nuevo, y cambiar `DATABASE_URL` en su `.env`.
- Amplify no permite renombrar una app: se creó una nueva, `miclubcr` (la de `amplify.jsonc`), para producción, con un bucket S3
  propio conectado. Producción está desplegada desde `main` en `miclubcr.com`, con la base RDS
  `miclubcr-production`.
- Siguen como `selloclub`: el perfil local de AWS y la app anterior con su `preview` (RDS, bucket, rol). Para desplegar ahí:
  `aws amplifygen3 deploy --app selloclub`.
- Antes del primer cliente real: red privada con grupo de seguridad propio (hoy comparte el de `preview`) y respaldos de más
  de 1 día (el plan gratuito de AWS no lo permite).
- SES verificó `miclubcr.com` (us-east-2), pero AWS negó dos veces el acceso a producción: se cambia a Resend (ver "Correo con Resend").
- Pendiente fuera del código: el nombre guardado en Ajustes de la plataforma en `preview` y su `EMAIL_FROM`.

## Citas recurrentes (2026-12-25, rama `feature/citas-recurrentes`)

- Al agendar desde el panel, "Repetir la cita": cada 1, 2, 3 o 4 semanas, durante 1, 2, 3, 6 o 12 meses (máximo 1 año).
  La primera fecha sigue limitada a 60 días. Se crean citas normales unidas por `appointment_series`.
- Antes de guardar se muestra cuántas citas se crean y qué fechas se omiten (ocupadas o sin atención). Si la
  disponibilidad cambia mientras tanto, no se guarda nada y se pide revisar de nuevo.
- Reprogramar o editar aplica a una sola cita. Se puede cancelar "esta y las siguientes".
- Las citas de una serie no cuentan para el límite de reservas en línea del cliente.
- Migración `20261230000000_appointment_series`: **falta aplicarla en producción antes de desplegar**.
- Pruebas: 763 unitarias y de integración, lint, tipos, build y el E2E de barbería (incluye crear y cancelar una serie).

## WhatsApp por negocio (2026-12-25, rama `feature/whatsapp-por-negocio`)

- Confirmaciones y recordatorios automáticos de citas desde la cuenta de WhatsApp de cada negocio. Todo se configura en el admin:
  modo (apagado, simulado, Meta), datos de Meta cifrados, webhook, plantillas, prueba e historial. Guía: [docs/WHATSAPP.md](docs/WHATSAPP.md).
- El personal ve en la ficha de la cita cada mensaje y su estado; los simulados llevan etiqueta.
- **El modo Meta no se ha verificado contra una cuenta real de Meta**: solo con un doble de prueba.
- Falta para producción: aplicar la migración `20261231000000_whatsapp_accounts`, definir `MESSAGING_ENCRYPTION_KEY` y crear la tarea
  programada que llame a `POST /api/cron/whatsapp`.
- No incluido: número que ya se usa en la app (coexistencia / Tech Provider), respuestas de clientes, aviso de cancelación.

## Cédula como identificador del cliente — fundamento (2026-12-27, rama `feature/cedula-cliente-fundamento`)

Primer PR de tres. La cédula (Costa Rica) es el identificador primario del cliente **de cara al negocio**,
**única por negocio** (el correo sigue siendo la identidad global obligatoria). Acepta cédula física (9 dígitos)
y DIMEX (11–12); se guarda en forma canónica (solo dígitos). Validación de formato, no de dígito verificador.

- Esquema: columna `cedula` en `customer_business_profiles` + índice único **parcial** por negocio
  (`WHERE cedula IS NOT NULL`, migración `20270101000000_customer_cedula`). Anonimizar pone `cedula = NULL` (la libera).
- Dominio puro reutilizable `src/server/lib/cedula.ts` (`normalizeCedula`, `isValidCedula`, `cedulaSchema`), con tests unitarios.
- Alta en un programa (QR, `joinProgram`): pide cédula obligatoria; colisión por negocio → error de validación en el campo.
- Área de clientes del panel: búsqueda por cédula y cédula visible en lista y detalle; incluida en la exportación de datos.

### Agenda pública con cédula + correo (PR 2b, 2026-12-27, rama `feature/cedula-agenda-publica`)

Segundo PR de tres. La reserva desde el enlace del negocio y el alta en persona ahora identifican al cliente.

- **Reserva pública** (`/agendar/[token]`): pide cédula + correo + nombre + teléfono. Misma identidad que el alta por
  QR (`joinProgram`): el correo es la identidad global (se crea si es nueva) y la cédula el identificador en el negocio.
  La cita siempre queda ligada al perfil del cliente en el negocio (se acabó el invitado sin registro desde el enlace).
- **Anti-enumeración** (igual que `joinProgram`): solo se escriben/actualizan datos del perfil —cédula incluida— cuando
  quien agenda es de confianza (correo nuevo o su propia sesión); a un correo ajeno ya registrado solo se le liga la
  cita. Un correo cuyo dueño pidió la eliminación responde "cita recibida" sin crear nada. Límite de tasa por correo.
- **Alta en persona** (agenda del personal, "Guardar como cliente", y visita sin cita): ahora exige cédula.
  `registerCustomerInPersonTx` la guarda y, en un perfil existente sin cédula, se la fija sin tocar el resto.

### Sellar por cédula en caja (PR 2c, 2026-12-27, rama `feature/cedula-sellar-en-caja`)

Tercer y último PR. La pantalla **Escanear** (`/panel/[slug]/escanear`) ahora ofrece dos vías: QR o **cédula**.

- **Por cédula**: el personal elige programa (automático si hay uno solo) y escribe la cédula. Si el cliente existe,
  se resuelve su tarjeta ACTIVA del programa (se le emite si no la tenía) y queda lista para sellar con el flujo de siempre.
- **Alta al vuelo**: si ninguna cédula coincide, se registra al cliente en caja (cédula + correo + nombre, teléfono
  opcional, términos aceptados en persona), se emite su tarjeta y se abre para el primer sello. Reutiliza
  `registerCustomerInPersonTx` e `issueCardTx`. Gated por `stamp:create` (lo puede hacer un EMPLOYEE en caja).
- Servicio: `findCardByCedula` y `registerAndIssueByCedula` en `loyalty/service.ts`; respetan RLS por negocio
  (cédula/programa de otro negocio → no se encuentra / `NOT_FOUND`), disponibilidad del programa y `maxCards`.

**Con esto queda completa la identificación del cliente por cédula** (QR, agenda pública, alta en persona y caja).

## Correo con Resend (2026-12-30, rama `feature/correo-resend`)

- AWS negó dos veces sacar SES del modo de prueba, así que el proveedor pasa a ser Resend. El envío sigue siendo SMTP
  genérico: solo cambian `SMTP_URL` y el DNS (docs/DEPLOYMENT.md §2a).
- El envío tiene límites de espera (10 s para conectar, 20 s de inactividad) para no dejar colgada la petición del usuario.
- **En producción desde el 2026-12-30.** Dominio `miclubcr.com` verificado en Resend, con una API key por entorno.
- Probado con correos reales: invitación, recuperación de contraseña y enlace de acceso del cliente en `preview`;
  recuperación de contraseña en producción.
- A vigilar: el plan gratuito permite 100 correos al día, sumando `preview` y producción.
- Pendiente: quitar los registros DNS de SES cuando Resend lleve unos días estable.

## Rendimiento del inicio del panel y Reportes (2026-12-30, rama `fix/rendimiento-reportes`)

- La serie de sellos y canjes releía todos los sellos del negocio por cada día del gráfico. Ahora cada tabla se lee y se
  agrupa una vez (`activitySeriesSql` en `reports/service.ts`); los números no cambian.
- Medido en local con 10.000 clientes y 120.000 sellos en un negocio: inicio de 7,2 s a 0,34 s; reportes de 30 días de
  6,8 s a 0,17 s; los de 90 y 365 días pasaban el límite de 10 s y fallaban, ahora 0,31 s y 0,88 s.
- `tests/integration/reports.test.ts` compara cada periodo con el conteo directo (también con cambio de hora) y revisa el
  plan de la consulta para que no vuelva la subconsulta por periodo.
- Pendiente: precargar solo el juego `latin` de las tipografías, caché de los ajustes en la portada e índices para el
  orden por fecha de clientes y tarjetas.

## Bloqueos (externos)

| Bloqueo | Necesita | Estado mientras tanto |
|---|---|---|
| Apple Wallet real | Pass Type ID, certificado y clave, WWDR, Team ID, dominio HTTPS | Botón oculto; código probado con certificados autofirmados |
| Google Wallet real | Issuer ID, cuenta de servicio, acceso de publicación | Botón oculto; API simulada en pruebas |
| Tipo de push APNs | Prueba con un iPhone real | Se envía `apns-push-type: background`; verificar |
| Textos legales | Revisión legal | `/legal/*` son borradores |
| Texto de consentimiento WhatsApp (Ley 8968) | Revisión legal | Versión `wa-2026-12-v2` sin revisar; no lanzar campañas sin ella |
| Imágenes Docker | Entorno con Docker | Archivos escritos pero no construidos |

## Pendiente (no bloqueado; fuera del MVP actual)

- **Planes y facturación**: existe el modelo `Plan`, pero no se aplica ningún límite. El cobro anual se registra a mano (ver "Suscripción").
- **Transferencia de propiedad** del negocio (no hay flujo dedicado; solo puede haber un propietario activo).
- **Borrado de clientes a nivel plataforma**. Hoy cada negocio anonimiza o exporta sus propios clientes.
- **Retención de `audit_logs`** y purga automática.
- Otros idiomas: la estructura i18n existe, pero solo hay `es`.
- Panel de monitoreo del outbox (las métricas existen en `walletSyncStats()`, sin UI).

## Próximos pasos

1. Abrir el PR de `feature/selloclub-foundation` → `main` y revisar que el CI pase en GitHub.
2. Validar `docker compose up --build` en una máquina con Docker.
3. Obtener las credenciales de Apple y Google, desplegar en un dominio HTTPS y hacer las verificaciones manuales de
   [docs/WALLETS.md](docs/WALLETS.md).
4. Revisión legal de términos y privacidad.
5. Decidir el modelo de planes y facturación, e implementar los límites.
