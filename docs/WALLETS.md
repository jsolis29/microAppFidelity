# Apple Wallet y Google Wallet

> **Estado:** el código está implementado y probado con certificados autofirmados y adaptadores simulados.
> **No se ha verificado contra Apple ni Google reales**: faltan las credenciales de la cuenta del negocio
> (ver "Qué falta"). Mientras no estén configuradas, los botones de wallet no se muestran y la tarjeta
> web funciona igual.

## Cómo funciona

1. Al registrarse con el QR, el cliente llega a su tarjeta (`/mis-tarjetas/[cardId]?nueva=1`) y ve el botón
   *Agregar a Apple Wallet* (iPhone) o *Agregar a Google Wallet* (Android) en el mensaje de bienvenida.
   El celular se detecta por el user-agent (`src/lib/wallet-platform.ts`); el wallet del otro sistema queda como
   enlace secundario y en computadoras se muestran ambos. Solo aparecen wallets con credenciales configuradas.
2. Se crea (una sola vez) un registro `wallet_passes` por tarjeta y plataforma.
3. Cada cambio en la tarjeta (sello, ajuste, canje, expiración) inserta un evento en `wallet_sync_events`
   **en la misma transacción** (transactional outbox). Si Apple o Google fallan, el sello no se pierde.
4. El worker (`npm run worker`, o `POST /api/cron/wallet-sync`) reclama eventos con
   `FOR UPDATE SKIP LOCKED` y:
   - **Apple:** marca el pase como actualizado y envía un push APNs vacío a cada dispositivo registrado;
     el iPhone descarga el pase nuevo desde el servicio web de PassKit.
   - **Google:** actualiza la clase y el objeto de lealtad por la API REST.
5. Reintentos con backoff exponencial (30 s × 2ⁿ⁻¹, máx. 1 h, jitter ±20 %). Tras 8 intentos, o ante
   un error permanente (4xx distinto de 429), el evento pasa a `DEAD` y queda en el log.
   Los tokens APNs inválidos (410) se eliminan.

Métricas del outbox: `walletSyncStats()` (conteo por estado); el super admin ve qué integraciones están
configuradas en *Configuración → Integraciones*.

## Apple Wallet

### Requisitos

- Cuenta de pago en el **Apple Developer Program**.
- La app servida por **HTTPS** con un dominio público: `webServiceURL` = `${APP_URL}/api/wallet/apple`.
  Apple no acepta `http://` ni `localhost` para el servicio web; sin él, el pase se instala pero
  **no se actualiza** solo.

### Pasos

1. En developer.apple.com → *Identifiers* → crear un **Pass Type ID** (p. ej. `pass.com.tuempresa.selloclub`).
2. Crear el certificado del Pass Type ID (subir un CSR) y descargar el `.cer`.
3. Convertirlo a PEM y extraer la clave:
   ```sh
   openssl x509 -inform der -in pass.cer -out signerCert.pem
   # Si exportaste un .p12 desde el Llavero:
   openssl pkcs12 -in pass.p12 -clcerts -nokeys -out signerCert.pem
   openssl pkcs12 -in pass.p12 -nocerts -out signerKey.pem   # pide passphrase
   ```
4. Descargar el certificado intermedio **Apple WWDR (G4)** y convertirlo a PEM:
   ```sh
   openssl x509 -inform der -in AppleWWDRCAG4.cer -out wwdr.pem
   ```
5. Codificar en base64 (una línea) y definir las variables:
   ```sh
   base64 -w0 signerCert.pem   # → APPLE_PASS_CERT_PEM_BASE64
   base64 -w0 signerKey.pem    # → APPLE_PASS_KEY_PEM_BASE64
   base64 -w0 wwdr.pem         # → APPLE_WWDR_CERT_PEM_BASE64
   ```
   | Variable | Valor |
   |---|---|
   | `APPLE_PASS_TYPE_ID` | el Pass Type ID |
   | `APPLE_TEAM_ID` | Team ID (10 caracteres) |
   | `APPLE_PASS_KEY_PASSPHRASE` | passphrase de la clave, si tiene |
   | `WALLET_AUTH_SECRET` | aleatorio ≥ 32 caracteres: `openssl rand -base64 48` |

   `WALLET_AUTH_SECRET` deriva el `authenticationToken` de cada pase (HMAC del número de serie).
   **No lo cambies** una vez emitidos pases: los iPhone dejarían de poder actualizarlos.
6. Reiniciar web y worker. El botón *Añadir a Apple Wallet* aparece cuando todas las variables están definidas.

### Verificación manual pendiente

- Instalar un pase en un iPhone real, dar un sello y confirmar que se actualiza en segundos.
- Confirmar los encabezados APNs: se envía `apns-push-type: background` con `apns-topic` = Pass Type ID.
  La documentación de PassKit no especifica el tipo de push; si Apple rechaza `background`, ajustar
  `sendApplePushes` en [src/server/wallet/apple.ts](../src/server/wallet/apple.ts).
- Revisar en Consola (macOS) los logs de PassKit del dispositivo si el registro no llega
  (`POST /api/wallet/apple/v1/devices/...`).

## Google Wallet

### Requisitos

- Cuenta en la **Google Pay & Wallet Console** con un **Issuer ID**.
- Un proyecto de Google Cloud con la **Google Wallet API** habilitada y una **cuenta de servicio**
  con clave JSON. Añadir el correo de la cuenta de servicio como usuario en la Wallet Console.
- `APP_URL` en **HTTPS**: las imágenes (logo/icono) las descarga Google desde `${APP_URL}/api/files/...`
  y el enlace "Guardar" declara `origins: [APP_URL]`. Si el negocio no subió imagen se usa
  `/api/brand/wallet-logo` (Google exige `programLogo`).

### Pasos

1. Copiar el Issuer ID → `GOOGLE_WALLET_ISSUER_ID`.
2. `base64 -w0 service-account.json` → `GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64`.
3. Reiniciar web y worker. Aparece *Guardar en Google Wallet*.
4. Las clases se crean con `reviewStatus: UNDER_REVIEW`. En modo demo de la Wallet Console solo las
   cuentas de prueba pueden guardar pases; para producción hay que **solicitar acceso de publicación**
   a Google.

### Verificación manual pendiente

- Guardar un pase en Android, dar un sello y confirmar la actualización.
- Confirmar que la clase pasa la revisión de Google con los textos e imágenes reales.

## Qué falta (bloqueos externos)

| Falta | Quién lo provee | Efecto mientras tanto |
|---|---|---|
| Certificado Pass Type ID + clave, WWDR, Team ID | Cuenta Apple Developer del operador | Sin botón de Apple Wallet |
| Dominio HTTPS público | Despliegue | Pases Apple sin actualización automática; sin imágenes en Google |
| Issuer ID + cuenta de servicio | Google Pay & Wallet Console / Google Cloud | Sin botón de Google Wallet |
| Acceso de publicación de Google | Revisión de Google | Solo cuentas de prueba pueden guardar |
| Prueba en dispositivos reales | QA con credenciales | Nada se ha probado fuera de los tests automatizados |

## Pruebas automatizadas

[tests/integration/wallet.test.ts](../tests/integration/wallet.test.ts), contra PostgreSQL real:

- `pass.json` (campos, código QR, `authenticationToken`, `webServiceURL`) y `.pkpass` firmado
  (con certificados autofirmados generados en la prueba).
- Aislamiento: no se emiten pases de tarjetas ajenas.
- Servicio web de PassKit: registro con token válido/inválido, seriales actualizados, `304 Not Modified`, baja.
- Outbox: el sello encola en la misma transacción; éxito; error temporal → `FAILED` con backoff;
  `DEAD` tras el máximo de intentos; error permanente de Google → `DEAD`; limpieza de tokens 410.
- `programLogo` siempre presente en la clase de Google.
