# Despliegue

MiClubCR es un monolito modular con dos procesos del mismo código:

| Proceso | Comando | Imagen (`Dockerfile`) |
|---|---|---|
| Web (Next.js) | `node server.js` (standalone) | target `runner` |
| Worker de wallets | `npm run worker` | target `tools` |
| Migraciones (una vez por despliegue) | `npx prisma migrate deploy` | target `tools` |

Alternativa sin worker permanente: un cron externo cada minuto con
`POST /api/cron/wallet-sync` y otro con `POST /api/cron/whatsapp`, ambos con `Authorization: Bearer $CRON_SECRET`.

## 0. Pruebas rápidas: app local + túnel de Cloudflare

Para mostrar la app o probar el QR desde celulares sin desplegar nada. Expone tu PC con una URL
`https://….trycloudflare.com` (túnel rápido, sin cuenta de Cloudflare).

1. Instala cloudflared una vez: `winget install --id Cloudflare.cloudflared` (macOS: `brew install cloudflared`).
2. Base de datos en marcha: `npm run db:start` (en otra terminal) y, la primera vez, `npm run db:migrate` y `npm run db:seed`.
3. Detén `npm run dev` si está corriendo (usa el mismo puerto) y ejecuta uno de:
   - `npm run tunnel:dev`: modo desarrollo. No requiere SMTP; los correos (invitaciones, enlaces de acceso)
     se muestran en la terminal.
   - `npm run tunnel`: modo producción, más rápido. Requiere `npm run build` y `SMTP_URL` en `.env`.
4. Espera el recuadro "MiClubCR en internet" (alrededor de un minuto) y comparte esa URL.

El script ([scripts/tunnel.ts](../scripts/tunnel.ts)) abre el túnel, toma la URL y arranca Next con
`APP_URL` igual a esa URL, para que los QR, las invitaciones y los enlaces apunten a la dirección pública.

Limitaciones:
- **La URL cambia cada vez** que reinicias el comando: los QR impresos dejan de servir. Para una URL fija
  hace falta un dominio propio en Cloudflare y un túnel con nombre (`cloudflared tunnel create`).
- Funciona solo mientras la terminal y la PC estén encendidas.
- Cierra con **Ctrl+C**: cerrar la ventana de golpe puede dejar `cloudflared` o Next corriendo.
- Wallets: siguen sin credenciales (ver [WALLETS.md](WALLETS.md)). Con ellas, Apple aceptaría la URL HTTPS del túnel,
  pero cambiaría en cada reinicio y los pases ya instalados dejarían de actualizarse.

## 1. Base de datos (PostgreSQL ≥ 16; probado con 18)

**Requisito de seguridad:** la app debe conectarse con un rol **sin `SUPERUSER` ni `BYPASSRLS`**.
Con cualquiera de los dos, PostgreSQL ignora Row Level Security y desaparece el aislamiento entre negocios.
Un test (`db-security.test.ts`) lo verifica.

```sql
CREATE ROLE miclubcr_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '<secreto>';
CREATE DATABASE miclubcr OWNER miclubcr_app ENCODING 'UTF8' TEMPLATE template0;
```

- La base debe ser **UTF8** (hay textos con emojis y acentos).
- La migración de citas (`20261216000000_barbershop_appointments`) ejecuta `CREATE EXTENSION IF NOT EXISTS btree_gist`
  para la constraint que impide la doble reserva. `btree_gist` es una extensión *trusted* (PostgreSQL ≥ 13): el dueño
  de la base puede crearla sin ser superusuario, pero el proveedor debe permitirla (RDS, Cloud SQL, Neon y Supabase la
  incluyen; en Azure hay que añadirla a `azure.extensions`). Si el rol de la app no puede crearla, créala una vez con
  el usuario admin (`CREATE EXTENSION btree_gist;`) antes de migrar.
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
| `DATABASE_URL` | sí | rol sin superusuario/BYPASSRLS; en producción la app no conecta si lo tiene |
| `APP_URL` | sí | URL pública **HTTPS**; se usa en enlaces de correo, QR y wallets |
| `SMTP_URL` | sí | `smtps://usuario:clave@host:465`; la app no arranca en producción sin ella (sección 2a) |
| `EMAIL_FROM` | sí | remitente verificado en el proveedor SMTP |
| `STORAGE_DIR` | sí | directorio **persistente** para logos/iconos (en Docker: volumen `/data/uploads`) |
| `BUCKET_NAME`, `BUCKET_REGION` | solo con S3 | si están, los archivos van a S3 y `STORAGE_DIR` no se usa |
| `CRON_SECRET` | si se usa el endpoint de cron | aleatorio largo |
| `LOG_LEVEL` | no | `info` por defecto; logs JSON (pino) con datos sensibles redactados |
| `WALLET_AUTH_SECRET`, `APPLE_*`, `GOOGLE_WALLET_*` | no | ver [WALLETS.md](WALLETS.md) |

No hay secretos en el repositorio. `.env*` está en `.gitignore` (salvo `.env.example`).

### 2a. Correo con Resend

La app envía por SMTP genérico: cambiar de proveedor es cambiar `SMTP_URL` y verificar el dominio, sin tocar código.

1. En Resend, agrega el dominio `miclubcr.com` con el rastreo de clics y aperturas **desactivado** (reescribe los
   enlaces de acceso).
2. Crea en Cloudflare los registros DNS que indique Resend, como **DNS only**. Ya existe un registro `_dmarc`: no crees otro.
3. Crea una API key por entorno, con permiso solo de envío.
4. Define `SMTP_URL` como secreto: `smtps://resend:API_KEY@smtp.resend.com:465`. `EMAIL_FROM` debe usar el dominio
   verificado. Se aplican en el siguiente despliegue.
5. Prueba en `preview` con correos reales: enlace de acceso, invitación y recuperación de contraseña.

El plan gratuito permite 100 correos al día y 3.000 al mes (consultado el 2026-12-30). Al llegar al tope los envíos
fallan: la app lo registra como `email.failed` y el destinatario no recibe su enlace. Si un envío tarda, la app espera
10 segundos para conectar y 20 de inactividad antes de darlo por fallido.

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

## 4b. AWS Amplify (Gen 3) + RDS

`amplify.jsonc` define el build y la app (`miclubcr`); la base es PostgreSQL en RDS. El `preview` anterior sigue en la app
`selloclub`: para desplegar ahí, agrega `--app selloclub` a los comandos.

- **No uses la base administrada de Amplify:** su único rol utilizable (`amplify_admin`) tiene `BYPASSRLS` y no puede
  crear roles (comprobado el 2026-12-15). En producción la app se niega a conectar con un rol así (`/api/health` → 503).
- **RDS:** crea el rol de la sección 1 y usa ese en `DATABASE_URL`, nunca el administrador. Con un host
  `*.rds.amazonaws.com` la app exige TLS y verifica el certificado con [rds-ca.ts](../src/server/db/rds-ca.ts), que
  solo cubre **us-east-2**.
- **Red de `preview`:** la instancia es accesible desde internet porque Amplify no tiene IP fija. Solo para pruebas:
  con clientes reales, ponla en una red privada con un conector de Amplify y NAT.
- **Migraciones:** Amplify no las aplica. Ejecuta `npx prisma migrate deploy` contra RDS **antes** de desplegar código
  que las necesite.
- **Archivos:** el disco es de solo lectura. Hace falta un bucket S3 conectado con
  `aws amplifygen3 integration connect s3`, que define `BUCKET_NAME` y `BUCKET_REGION`.
- **Variables:** `aws amplifygen3 var set` para `APP_URL`, `EMAIL_FROM` y `TRUSTED_PROXY_HOPS=4` (sección 5); con `--secret` para `DATABASE_URL`,
  `SMTP_URL`, `CRON_SECRET` y `MESSAGING_ENCRYPTION_KEY` (docs/WHATSAPP.md). Se aplican en el siguiente despliegue.
- **Worker:** no hay procesos permanentes ni cron. Un programador externo debe llamar cada minuto a
  `POST /api/cron/wallet-sync` y a `POST /api/cron/whatsapp`.

## 4c. Sitio web de un negocio en su dominio propio

Un negocio con el sitio web activado (Admin → Negocios → [negocio] → Sitio web) se ve en `APP_URL/sitio/<slug>`
(vista previa, fuera de buscadores) y, con dominio, en ese dominio. Es la misma app: [src/proxy.ts](../src/proxy.ts)
reescribe cualquier host que no sea de la plataforma a `/sitio/<dominio>/…`. En ese dominio no existen `/admin`,
`/panel` ni el resto de la app.

Hosts de la plataforma: el de `APP_URL` (con o sin `www.`), `localhost`, `*.amplifyapp.com` y los de
`PLATFORM_HOSTS` (separados por comas). **Si la plataforma tiene otro host además de `APP_URL`, agrégalo a
`PLATFORM_HOSTS`**: si no, ese host se trataría como el sitio de un negocio y daría 404.

Pasos para publicar un dominio (por ejemplo `esteticapatitos.com`):

1. En el admin, activa el sitio y escribe el dominio (sin `www`). La vista previa ya funciona.
2. En Amplify: Hosting → Dominios personalizados → agrega `esteticapatitos.com` con `www` en la rama de producción.
   Amplify crea el certificado SSL y muestra los registros DNS.
3. El cliente crea esos registros donde compró el dominio: `CNAME` para `www` y `ALIAS`/`ANAME` para el dominio raíz,
   o delega el dominio en Route 53. Si su proveedor no admite `ALIAS`, redirige el raíz a `www`.
4. Cuando Amplify marque el dominio como disponible, abre `https://esteticapatitos.com` y prueba agendar.

### Dominio de la plataforma y subdominios de clientes (`miclubcr.com`)

La app vive en `miclubcr.com` y cada negocio sin dominio propio puede tener uno nuestro, por ejemplo
`sirius.miclubcr.com`. El código ya lo distingue: `miclubcr.com` y `www.miclubcr.com` son la plataforma y cualquier otro
subdominio es el sitio de un negocio (probado en `tests/unit/website-domain.test.ts`).

1. Compra `miclubcr.com` en Cloudflare Registrar, con renovación automática y verificación en dos pasos. Route 53 no
   vende dominios a cuentas de AWS en el plan gratuito (comprobado el 2026-12-25). Mientras el dominio esté registrado
   en Cloudflare, su DNS también se administra ahí.
2. **Antes del primer despliegue de producción**: `aws amplifygen3 var set APP_URL https://miclubcr.com -e production` y
   `EMAIL_FROM` con un remitente del dominio (por ejemplo `MiClubCR <no-reply@miclubcr.com>`, verificado en el proveedor
   de correo). Sin `APP_URL` correcto, `miclubcr.com` se trataría como el sitio de un negocio.
3. Despliega producción (`domain add` exige que el entorno ya tenga un despliegue). Luego
   `aws amplifygen3 domain add miclubcr.com -e production` y `aws amplifygen3 domain add www.miclubcr.com -e production`.
   Crea en Cloudflare los registros DNS que indique Amplify, los del certificado y los del dominio, todos como
   **DNS only** (nube gris). Para el dominio raíz, Cloudflare admite un `CNAME` en `@`.
4. Por cada cliente: `aws amplifygen3 domain add sirius.miclubcr.com -e production` y, en el admin, escribe
   `sirius.miclubcr.com` como dominio del sitio. Crea también sus registros en Cloudflare (DNS only). Amplify Gen 3 no admite comodines (`*.miclubcr.com`): cada subdominio se
   agrega aparte y cuenta para el límite de dominios de la app.
5. No uses como subdominio de cliente un nombre que la plataforma necesite (`www`, `app`, `api`, `mail`). Si la app
   se sirve también desde otro host, agrégalo a `PLATFORM_HOSTS`.

Pendiente de comprobar en Amplify, con el primer dominio real:

- Que la app reciba el dominio del cliente en `X-Forwarded-Host` o `Host`, no el de Amplify. El proxy usa
  `X-Forwarded-Host` y, si no viene, `Host`. Si llega otro valor, el dominio mostrará la app de la plataforma.
- Que agendar funcione: Next.js compara el `Origin` del formulario con ese mismo host.
- Cuántos dominios personalizados admite una app de Amplify (hay un límite por app, ampliable con una solicitud).
  Con muchos clientes conviene automatizar el alta o poner CloudFront delante.
- HSTS lleva `includeSubDomains`: en el dominio del cliente obliga a HTTPS en todos sus subdominios. Avísale si
  usa subdominios sin HTTPS.

## 5. HTTPS, proxy y cabeceras

- Termina TLS en un proxy (Caddy, nginx, el balanceador del proveedor) y reenvía `Host` y `X-Forwarded-*`.
- **IP del visitante:** los límites de intentos y la auditoría usan la entrada de `X-Forwarded-For` que agregó el proxy,
  contando desde la derecha. `TRUSTED_PROXY_HOPS` (por defecto `1`) dice cuántos proxies agregan una IP. Si el valor es
  menor al real, todos los visitantes comparten la IP de un proxy y se bloquean entre sí; si es mayor, la IP se puede
  falsificar. Compruébalo en cada alojamiento: abre `/api/wallet/apple/v1/x` con un `X-Forwarded-For` inventado y mira
  que la clave `apple-ws:…` de `rate_limit_buckets` sea tu IP pública. En **Amplify el valor es `4`**
  (comprobado en `preview` el 2026-12-15: visitante, CloudFront, una IP privada y EC2; no borra lo que envía el
  visitante). Defínelo también en `production` **antes** del primer despliegue: con el valor por defecto todos los
  visitantes compartirían el límite. Si Amplify cambia su red, hay que volver a comprobarlo.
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
  volumen compartido (NFS/EFS), o usar S3 con `BUCKET_NAME`.

## 8. CI

[.github/workflows/ci.yml](../.github/workflows/ci.yml): lint, typecheck, `npm audit` (dependencias de
producción), build, pruebas de integración contra PostgreSQL 18 con un rol sin privilegios, y E2E con
Playwright (Chromium móvil) sobre una base migrada y sembrada.
