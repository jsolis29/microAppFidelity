# SelloClub — Arquitectura

Plataforma SaaS multiempresa de fidelización mediante tarjetas digitales de sellos,
con pases para Apple Wallet y Google Wallet.

## 1. Análisis de requisitos (resumen)

| Área | Requisito clave | Consecuencia técnica |
|---|---|---|
| Multi-tenancy | Un negocio jamás accede a datos de otro | `business_id` en cada entidad del tenant, servicio con contexto de tenant derivado de la sesión, RLS en PostgreSQL como segunda barrera |
| Sellos | Operación crítica, auditable, sin duplicados | Libro mayor (`stamp_transactions`) + saldo en caché actualizado en la misma transacción con bloqueo de fila; clave de idempotencia única |
| Canjes | Sin canjes duplicados, atómicos | Transacción con `SELECT … FOR UPDATE`, estado explícito de la recompensa |
| Cliente | Tarjeta en < 1 minuto, sin contraseña | Registro con nombre + correo, sesión de dispositivo inmediata, enlace mágico para recuperar acceso |
| Wallets | Apple y Google, actualizaciones | Transactional outbox (`wallet_sync_events`) + worker con reintentos y backoff |
| Seguridad | RBAC en backend, IDOR, CSRF, XSS, rate limit | Autorización en cada caso de uso, IDs no adivinables, Server Actions (verificación de origen), CSP, límites en PostgreSQL |

## 2. Riesgos identificados

1. **Fuga entre tenants (crítico).** Mitigación: el `businessId` nunca viene del cliente;
   se resuelve desde la membresía del usuario autenticado. Todas las consultas del tenant
   pasan por `withTenant()`, que fija `app.business_id` en la transacción, y las políticas
   RLS (`FORCE ROW LEVEL SECURITY`) rechazan filas de otros negocios aunque el código falle.
   Pruebas de aislamiento automatizadas.
2. **Auto-otorgamiento de sellos.** El QR solo contiene un código opaco que *identifica* la
   tarjeta. Registrar un sello exige sesión de personal con permiso `stamp:create` en ese
   negocio.
3. **Doble clic / reintentos de red.** Clave de idempotencia generada por la pantalla de
   confirmación, restricción única `(business_id, idempotency_key)`.
4. **Concurrencia** (dos empleados sellan la misma tarjeta a la vez). Bloqueo de fila de la
   tarjeta + versión; el saldo nunca supera el requerido.
5. **Dependencia de APIs externas.** El sello se confirma al persistir en la base de datos;
   la sincronización de wallets es asíncrona y reintentable.
6. **Credenciales de wallet.** Solo en el servidor (variables de entorno / secretos), nunca
   en el bundle del navegador. Sin credenciales, la integración se reporta como
   *no configurada* y la UI no ofrece el botón.
7. **Subida de archivos.** Validación por *magic bytes*, tamaño máximo, re-codificación con
   `sharp` (elimina metadatos y contenido activo), SVG no permitido.
8. **Entorno local sin Docker.** Se usa `embedded-postgres` (binarios oficiales de
   PostgreSQL vía npm) para desarrollo y pruebas; Docker Compose queda disponible para quien
   lo tenga.

## 3. Stack definitivo y justificación

| Capa | Elección | Por qué |
|---|---|---|
| Framework | **Next.js (App Router) + React + TypeScript estricto** | Un solo despliegue (monolito modular), SSR para páginas públicas rápidas en móvil, Server Actions con protección CSRF integrada |
| UI | **Tailwind CSS + componentes estilo shadcn/ui (Radix)** | Componentes accesibles y propios en el repositorio, sin dependencia de un kit cerrado |
| Base de datos | **PostgreSQL** | Transacciones, bloqueos de fila, RLS, índices parciales |
| ORM | **Prisma 7** (adaptador `pg`) | Migraciones versionadas, tipado; SQL crudo para RLS y bloqueos |
| Validación | **Zod** | Esquemas compartidos entre formularios y backend; el backend siempre re-valida |
| Autenticación | **Sesiones propias en base de datos** (token opaco en cookie `httpOnly`, hash SHA-256 en BD), **Argon2id** para contraseñas del personal, **enlaces mágicos** para clientes | Auth.js v5 obliga a sesiones JWT con credenciales (no revocables) y su soporte de multi-tenant/roles es manual igualmente. Sesiones en BD permiten revocar, suspender y auditar. Es un módulo pequeño y probado |
| Estado servidor | Server Components + Server Actions; TanStack Query solo en pantallas muy interactivas (escáner) | Menos JS en el cliente |
| Logs | **pino** con redacción de campos sensibles | JSON estructurado |
| Wallet Apple | **passkit-generator** + servicio web PassKit propio + APNs HTTP/2 | Mecanismo oficial de Apple |
| Wallet Google | **Google Wallet API (REST)** con `google-auth-library` + JWT "Save to Google Wallet" | API oficial |
| Pruebas | **Vitest** (unidad + integración contra PostgreSQL real), **Playwright** (E2E) | |
| Infra | Dockerfile multi-etapa, Docker Compose, GitHub Actions | |

Se descartan microservicios: el único proceso adicional es el **worker** de sincronización
de wallets, que usa el mismo código (`npm run worker`) — también disponible como ruta
protegida `/api/cron/wallet-sync` para plataformas serverless.

## 4. Arquitectura lógica

```
Navegador ──► app/ (páginas, Server Actions, Route Handlers)  ← capa delgada: parsea, llama al servicio, mapea errores
                 │
                 ▼
          server/modules/<módulo>/service.ts   ← casos de uso: autorización + orquestación + auditoría
                 │            │
                 ▼            ▼
          domain.ts (puro)   repository.ts (Prisma, siempre dentro de withTenant)
                 │
                 ▼
          server/db (Prisma + RLS)   server/wallet (outbox, Apple, Google)   server/storage   server/email
```

Reglas:
- Ningún componente React contiene lógica de negocio crítica.
- Cada caso de uso recibe un `Actor` (resuelto de la sesión) y comprueba permisos con
  `assertPermission(actor, permiso, businessId)`.
- Los errores de dominio (`AppError` con código) se traducen a respuestas consistentes.

## 5. Multi-tenancy

- Tablas del tenant con `business_id NOT NULL` + índice.
- `withTenant(businessId, fn)` abre una transacción y ejecuta
  `set_config('app.business_id', …, true)`.
- Políticas RLS: `business_id = current_setting('app.business_id', true)::uuid` **o**
  `current_setting('app.bypass_rls', true) = 'on'` (solo para operaciones de plataforma:
  super admin, worker, seed). `withPlatform(fn)` fija el bypass y se usa exclusivamente desde
  servicios que ya verificaron el rol `SUPER_ADMIN` o en procesos internos.
- Rutas públicas (página de negocio, registro de cliente) resuelven el negocio por `slug`
  en un contexto de plataforma de **solo lectura de campos públicos**, y luego operan con
  `withTenant` de ese negocio.

## 6. Roles y permisos (RBAC)

| Permiso | SUPER_ADMIN | OWNER | MANAGER | EMPLOYEE |
|---|---|---|---|---|
| platform:manage (negocios, usuarios, auditoría global) | ✔ | | | |
| business:update (branding, contacto) | ✔ | ✔ | ✔ | |
| program:manage | ✔ | ✔ | ✔ | |
| staff:manage (invitar, revocar) | ✔ | ✔ | ✔ (solo empleados) | |
| customer:read | ✔ | ✔ | ✔ | ✔ (búsqueda básica) |
| card:read | ✔ | ✔ | ✔ | ✔ |
| stamp:create | | ✔ | ✔ | ✔ |
| stamp:adjust (corrección) | | ✔ | ✔ | |
| reward:redeem | | ✔ | ✔ | ✔ |
| report:read | ✔ | ✔ | ✔ | |
| audit:read (negocio) | ✔ | ✔ | | |

`CUSTOMER` no es una membresía: es una sesión de cliente que solo puede leer sus propias
tarjetas. SUPER_ADMIN no sella ni canjea (no es personal del negocio).

## 7. Sellos y recompensas

- `loyalty_cards.stamp_count` es un saldo en caché; la fuente de verdad es
  `stamp_transactions` (STAMP +1, ADJUSTMENT ±n, CYCLE_RESET −n). Una prueba verifica que
  `stamp_count = SUM(delta)` del ciclo actual.
- Sellar: `SELECT … FOR UPDATE` de la tarjeta → validar estado, programa activo, vigencia,
  límite por intervalo (anti-abuso) → insertar transacción con clave de idempotencia →
  actualizar saldo → si alcanza el requerido crear `rewards` (AVAILABLE) → crear evento de
  outbox → auditar. Todo en una transacción.
- Con recompensa disponible la tarjeta no acepta más sellos hasta canjear.
- Canjear: bloqueo de la tarjeta y la recompensa → `AVAILABLE → REDEEMED` → según
  `program.after_redeem`: `RESET_CYCLE` (transacción CYCLE_RESET, ciclo+1) o `NEW_CARD`
  (tarjeta → COMPLETED, se emite una nueva).

## 8. Sincronización de wallets (outbox)

`wallet_sync_events(status PENDING|PROCESSING|SUCCEEDED|FAILED|DEAD, attempts,
next_attempt_at, last_error)`. El worker toma lotes con `FOR UPDATE SKIP LOCKED`,
procesa cada pase (Apple: marca `updated_at` y envía push APNs a los dispositivos
registrados; Google: `PATCH loyaltyObject`), y reprograma con backoff exponencial con
jitter hasta `MAX_ATTEMPTS`, después `DEAD`. Idempotente: procesar dos veces el mismo
evento deja el mismo estado.

## 9. Estructura del repositorio

```
prisma/                 schema.prisma, migraciones SQL (incluye RLS), seed.ts
src/app/                rutas Next.js (público, auth, admin, dashboard de negocio, cliente, api)
src/components/ui/      componentes base (estilo shadcn)
src/components/         componentes de funcionalidad
src/server/             código solo-servidor (import 'server-only')
  auth/                 sesiones, contraseñas, enlaces mágicos, RBAC
  db/                   cliente Prisma, withTenant/withPlatform
  lib/                  errores, logger, rate limit, auditoría
  modules/<módulo>/     schemas.ts (Zod), domain.ts, repository.ts, service.ts
  wallet/               outbox, apple, google
  storage/ email/
src/landing/            plantillas del sitio web de cada negocio (ver src/landing/README.md)
src/i18n/               diccionarios (es) y helper t()
tests/unit|integration|e2e
docs/                   arquitectura, despliegue, wallets
```

## 10. Criterios de aceptación (MVP)

1. Un super admin crea un negocio con propietario; el propietario recibe invitación y entra.
2. El propietario personaliza nombre, colores, logo e icono; los cambios se ven en la página
   pública y en la tarjeta web.
3. El propietario crea un programa (N sellos, recompensa, estrategia tras canje).
4. Un cliente escanea el QR del programa, da nombre + correo, acepta términos y ve su
   tarjeta en < 1 minuto sin contraseña.
5. Un empleado escanea la tarjeta, confirma y registra un sello; un doble clic no crea dos.
6. Al completar la tarjeta aparece "Recompensa disponible"; el canje es único.
7. Tras el canje, la tarjeta se reinicia o se emite otra según el programa.
8. Un usuario de un negocio no puede leer ni modificar datos de otro (pruebas de
   aislamiento, incluido acceso directo por ID).
9. Toda acción administrativa y de sellos queda en auditoría.
10. Con credenciales de Apple/Google configuradas se emiten pases y se actualizan; sin ellas,
    la UI indica que la integración no está configurada.
