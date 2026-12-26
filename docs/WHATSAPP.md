# WhatsApp por negocio

Confirmaciones y recordatorios de citas que salen del WhatsApp **de cada negocio**, con su propia cuenta de Meta.
Se configura en **Admin → Negocios → (negocio) → WhatsApp del negocio** (solo super admin, y solo si el negocio tiene citas).

> **Estado:** el modo simulado funciona. El modo Meta está escrito según la documentación oficial (Graph API v27.0, leída el
> 2026-12-25) y probado con un doble de prueba, pero **falta verificarlo contra una cuenta real de Meta**.

## Modos

| Modo | Qué hace |
|---|---|
| Apagado | No crea ni envía mensajes. El botón manual de WhatsApp (wa.me) sigue disponible siempre. |
| Simulado | Todo el proceso sin enviar nada. Cada pasada avanza un estado: enviado → entregado → leído. Los teléfonos que terminan en 0000 fallan. Los mensajes llevan la etiqueta "Simulado". |
| Meta | Envía mensajes reales con las credenciales del negocio. Sirve igual para el número de prueba de Meta. |

## Cuándo se envía

- **Confirmación:** al agendar una cita ya confirmada o cuando el negocio la confirma. Las reservas en línea nacen pendientes, así que
  se envía cuando el negocio las confirma. Una serie envía una sola, por la primera cita.
- **Recordatorio:** 2, 4, 12, 24 o 48 horas antes, una vez por cita y hora. No se envía si la cita se agendó o se confirmó por WhatsApp
  dentro de ese mismo plazo.
- Antes de enviar se revisa de nuevo la cita, el teléfono, la lista "no contactar" y que el negocio esté activo.
- Al cancelar no se avisa al cliente.

## Quién procesa la cola

`npm run worker` (cada 15 s) o un cron que llame cada minuto a `POST /api/cron/whatsapp` con `Authorization: Bearer $CRON_SECRET`.
En Amplify hace falta ese cron externo: **sin él, los mensajes solo salen con el botón "Procesar pendientes ahora" del admin**.

Los errores temporales se reintentan hasta 5 veces. Si no se sabe si un mensaje salió (corte a mitad del envío), no se repite.

## Conectar el número de prueba de Meta

1. Define `MESSAGING_ENCRYPTION_KEY` en el servidor (`openssl rand -base64 32`). Cifra los tokens; si se cambia, hay que escribirlos otra vez.
2. En developers.facebook.com crea una app con el producto WhatsApp. **API Setup** muestra el Phone number ID, el WhatsApp Business
   Account ID y un token temporal, y ahí se autorizan los teléfonos que pueden recibir mensajes.
3. Escribe esos datos y el App Secret (Configuración de la app → Básica) en el admin, y toca **Probar conexión**.
4. Copia la URL y el token de verificación del admin en **WhatsApp → Configuration → Webhook**, y suscribe los campos `messages` y
   `message_template_status_update`. La URL debe ser pública y HTTPS.
5. Toca **Crear plantillas o actualizar su estado** hasta que las dos estén aprobadas.
6. Cambia el modo a **Meta** y envía una prueba.

El token temporal vence en pocas horas. Para dejarlo funcionando se usa el de un usuario del sistema con los permisos
`business_management`, `whatsapp_business_management` y `whatsapp_business_messaging`.

Sin confirmar en la documentación: cuántos teléfonos admite el número de prueba y si su cuenta permite crear plantillas propias.

## Número que el negocio ya usa

Conservar el número en la app de WhatsApp Business y a la vez enviar desde aquí ("coexistencia") exige que la plataforma sea Tech Provider
de Meta y use Embedded Signup. **No está construido.** Las respuestas de los clientes tampoco se muestran en el panel.

## Seguridad

- Token y App Secret: AES-256-GCM, ligados al negocio y al campo. El admin nunca los vuelve a mostrar y no van a logs ni auditoría.
- `whatsapp_messages` no guarda teléfono, nombre ni texto: se leen de la cita al enviar.
- El webhook es uno por negocio (`/api/webhooks/whatsapp/<id>`), valida `X-Hub-Signature-256` y solo cambia mensajes de ese negocio.
