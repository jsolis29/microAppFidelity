# Despliegue

SelloClub es un monolito modular con dos procesos del mismo código:

| Proceso | Comando | Imagen (`Dockerfile`) |
|---|---|---|
| Web (Next.js) | `node server.js` (standalone) | target `runner` |
| Worker de wallets | `npm run worker` | target `tools` |
| Migraciones (una vez por despliegue) | `npx prisma migrate deploy` | target `tools` |

Alternativa sin worker permanente: un cron externo cada minuto con
`POST /api/cron/wallet-sync` y `Authorization: Bearer $CRON_SECRET`.

## 1. Base de datos (PostgreSQL ≥ 16; probado con 18)

**Requisito de seguridad:** la app debe conectarse con un rol **sin `SUPERUSER` ni `BYPASSRLS`**.
Con cualquiera de los dos, PostgreSQL ignora Row Level Security y desaparece el aislamiento entre negocios.
Un test (`db-security.test.ts`) lo verifica.

```sql
CREATE ROLE selloclub_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '<secreto>';
CREATE DATABASE selloclub OWNER selloclub_app ENCODING 'UTF8' TEMPLATE template0;
```

- La base debe ser **UTF8** (hay textos con emojis y acentos).
- Las migraciones crean las políticas RLS con `FORCE ROW LEVEL SECURITY`, así que aplican también
  al dueño de las tablas: se pueden ejecutar con el mismo rol.
- Las conexiones fijan `TimeZone=UTC` (en [src/server/db/client.ts](../src/server/db/client.ts)); no hace falta configurar el servidor.
- En servicios gestionados (RDS, Cloud SQL, Neon, Supabase…) el usuario "admin" suele tener
  privilegios elevados: crea el rol de la app aparte y usa ese en `DATABASE_URL`.
- Respaldos: los del proveedor (PITR recomendado). La tabla `audit_logs` crece sin límite: definir retención.

## 2. Variables de entorno

Ver [.env.example](../.env.example). En producción:

| Variable | Obligatoria | Notas |
|---|---|---|
| `DATABASE_URL` | sí | rol sin superusuario/BYPASSRLS |
| `APP_URL` | sí | URL pública **HTTPS**; se usa en enlaces de correo, QR y wallets |
| `SMTP_URL` | sí | `smtps://usuario:clave@host:465`; la app no arranca en producción sin ella |
| `EMAIL_FROM` | sí | remitente verificado en el proveedor SMTP |
| `STORAGE_DIR` | sí | directorio **persistente** para logos/iconos (en Docker: volumen `/data/uploads`) |
| `CRON_SECRET` | si se usa el endpoint de cron | aleatorio largo |
| `LOG_LEVEL` | no | `info` por defecto; logs JSON (pino) con datos sensibles redactados |
| `WALLET_AUTH_SECRET`, `APPLE_*`, `GOOGLE_WALLET_*` | no | ver [WALLETS.md](WALLETS.md) |

No hay secretos en el repositorio. `.env*` está en `.gitignore` (salvo `.env.example`).

## 3. Primer despliegue

```sh
npm ci
npx prisma migrate deploy
npm run build
ADMIN_EMAIL=admin@tuempresa.com ADMIN_NAME="Admin" ADMIN_PASSWORD='...' npm run admin:create
node .next/standalone/server.js   # o `npm run start`
npm run worker                     # en otro proceso
```

Con `output: "standalone"` hay que copiar `.next/static` junto a `.next/standalone` (el Dockerfile ya lo hace).
**No ejecutes `npm run db:seed` en producción**: crea datos de demostración y se niega con `NODE_ENV=production`.

## 4. Docker

```sh
export POSTGRES_PASSWORD=... APP_DB_PASSWORD=...
docker compose up --build
docker compose run --rm -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... worker npm run admin:create
```

[docker-compose.yml](../docker-compose.yml) levanta PostgreSQL (crea el rol de la app con
[docker/postgres-init.sh](../docker/postgres-init.sh)), ejecuta migraciones, arranca web y worker y un
buzón SMTP de prueba (Mailpit, http://localhost:8025). Para producción, sustituye Mailpit por tu SMTP real
y pon un proxy HTTPS delante del puerto 3000.

> Los archivos Docker no se han podido construir en el entorno donde se escribieron (sin Docker). Validar
> con `docker compose up --build` antes del primer despliegue.

## 5. HTTPS, proxy y cabeceras

- Termina TLS en un proxy (Caddy, nginx, el balanceador del proveedor) y reenvía `Host` y `X-Forwarded-*`.
- Las cookies de sesión en producción son `__Host-…; Secure; HttpOnly; SameSite=Lax`: **requieren HTTPS**.
- La app ya envía CSP con nonce, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y
  `Permissions-Policy` (cámara solo para el propio sitio, para escanear QR).
- Server Actions verifican `Origin` contra `Host`: si el proxy reescribe `Host`, configura
  `experimental.serverActions.allowedOrigins` en `next.config.ts`.

## 6. Salud y monitoreo

- `GET /api/health` → `200 {"status":"ok","db":"ok"}` o `503` si PostgreSQL no responde. Úsalo como
  liveness/readiness. La imagen `runner` incluye `HEALTHCHECK`.
- Alertas recomendadas: eventos `DEAD` en `wallet_sync_events`, logs `wallet_sync.failed`,
  `apns.partial_failure`, errores 5xx.
- El worker se detiene limpiamente con `SIGTERM` (termina el lote en curso).

## 7. Escalado

- Web: sin estado (sesiones y límites de tasa en PostgreSQL), escala horizontalmente.
- Worker: puede haber varias réplicas; `SKIP LOCKED` evita procesar un evento dos veces.
- **Archivos:** el almacenamiento es disco local. Con más de una réplica web, `STORAGE_DIR` debe ser un
  volumen compartido (NFS/EFS) hasta que exista un driver S3 (pendiente).

## 8. CI

[.github/workflows/ci.yml](../.github/workflows/ci.yml): lint, typecheck, `npm audit` (dependencias de
producción), build, pruebas de integración contra PostgreSQL 18 con un rol sin privilegios, y E2E con
Playwright (Chromium móvil) sobre una base migrada y sembrada.
