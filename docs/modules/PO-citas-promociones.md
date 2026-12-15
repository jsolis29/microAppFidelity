# SelloClub: Citas para barberías y Promociones por WhatsApp (análisis de producto)

Autor: Loyalty Product Owner · Fecha: 2026-12-14 · Rama: `feature/barberia-citas-promociones`
Estado: **propuesta para aprobación**. No hay código. Las decisiones abiertas están en la sección 5.

---

## 0. Punto de partida (verificado en el código)

| Hecho | Dónde | Impacto en estos módulos |
|---|---|---|
| La fidelización es por **sellos**, no por puntos. El libro mayor es `stamp_transactions` (STAMP, ADJUSTMENT, CYCLE_RESET). | `prisma/schema.prisma`, `loyalty/service.ts` | No se crea un segundo sistema de puntos. Una cita completada, como mucho, **suma un sello** por la ruta existente `addStamp`. |
| `addStamp` bloquea la tarjeta (`FOR UPDATE`), exige una clave de idempotencia (`^[A-Za-z0-9_-]{16,80}$`, única por negocio) y aplica cooldown (60 s por defecto), `maxStampsPerDay`, vigencia y "recompensa pendiente". También encola `enqueueWalletSync`. | `loyalty/service.ts`, `loyalty/domain.ts` | Basta con una clave **determinística por cita** para garantizar como máximo un sello por cita. |
| `BusinessCategory` ya incluye `BARBERSHOP`. | schema | Se usa para activar el módulo de citas. |
| `CustomerBusinessProfile`: `displayName`, `phone?` (texto libre `^[+0-9 ()-]*$`, máx. 30), `marketingOptIn` (booleano) y `termsAcceptedAt`/`termsVersion`. **No** guarda fecha ni origen del consentimiento de marketing, ni cumpleaños. | schema, `cards/schemas.ts` | El consentimiento actual **no sirve** como prueba para WhatsApp (ver PRO-RN-20). El teléfono no está normalizado (no es E.164). |
| `Customer` es una identidad global con **`email` obligatorio y único**. El alta es por `/n/[slug]/p/[programId]`, con nombre, correo, teléfono opcional y la casilla "Quiero recibir novedades de {negocio}." | `cards/service.ts`, `join-form.tsx` | Un cliente walk-in sin correo **no puede tener tarjeta** hoy. Es una decisión clave (D1). |
| Al volver a registrarse (ruta de confianza), se actualizan el nombre y el teléfono, pero **no** `marketingOptIn`. El cliente no tiene ningún lugar para retirar el consentimiento. | `cards/service.ts` L105-108 | Hace falta un flujo de baja (PRO-RN-22). |
| La anonimización pone `phone=null` y `marketingOptIn=false`. | `cards/service.ts` L297 | También debe revocar el consentimiento nuevo y sacar al cliente de las campañas pendientes. |
| El "cliente recurrente" del dashboard se define como **sellos en 2 o más días distintos en 90 días**. No existe la entidad "visita". | `reports/service.ts` | Se define "visita" de forma explícita (CIT-RN-30) sin romper esa métrica. |
| RBAC actual: OWNER (todo), MANAGER (sin `audit:read`), EMPLOYEE (`customer:read`, `card:read`, `stamp:create`, `reward:redeem`). SUPER_ADMIN no opera en caja. | `auth/rbac.ts` | Se agregan permisos nuevos (sección 0.1). |
| La navegación móvil del panel tiene 6 entradas fijas, con "Escanear" al centro. | `panel/[slug]/layout.tsx` | En barberías, "Agenda" sustituye a "QR" en la barra inferior. |

### 0.1 Permisos nuevos propuestos

| Permiso | OWNER | MANAGER | EMPLOYEE | SUPER_ADMIN |
|---|---|---|---|---|
| `appointment:read` (agenda, citas, asistencias) | ✔ | ✔ | ✔ | ✔ (lectura) |
| `appointment:manage` (crear, editar, reprogramar, cambiar estado) | ✔ | ✔ | ✔ | |
| `barber:manage` (barberos, horarios, días libres) | ✔ | ✔ | | ✔ |
| `service:manage` (catálogo de servicios) | ✔ | ✔ | | ✔ |
| `promotion:manage` (promociones y campañas, borradores) | ✔ | ✔ | | ✔ (lectura) |
| `campaign:send` (preparar el envío y marcar como enviado) | ✔ | ✔ | | |
| `consent:manage` (registrar bajas y exclusiones) | ✔ | ✔ | ✔ (solo registrar una **baja**) | |

El EMPLOYEE puede registrar una baja (cuando el cliente se lo pide en el mostrador), pero nunca un alta de consentimiento.

---

## 1. Módulo 1: Citas y asistencias para barberías

### 1.1 Descripción funcional

Agenda simple para barberías pequeñas (de 1 a 8 barberos), pensada para el celular del dueño o del recepcionista. Incluye:

- **Barberos** como recurso de agenda (nombre, foto opcional, activo o inactivo, horario semanal, días libres). **Recomendación: el barbero es un recurso, no un usuario** (D2). Puede vincularse de forma opcional a una membresía existente (`userId`) para filtrar "Mis citas".
- **Servicios** (nombre, descripción, duración en minutos, precio en la moneda del negocio, activo).
- **Agenda** con vista de día (MVP) y de semana (P1), filtro por barbero, y crear, editar, reprogramar o cancelar citas con disponibilidad calculada.
- **Estados de la cita** con transiciones explícitas.
- **Asistencia (visita)**: registro de que el cliente fue atendido, ligado a negocio, cliente (si lo hay), cita (si la hay), barbero, servicio y fecha y hora. También existen las visitas sin cita (walk-in).
- **Integración con sellos**: al completar una cita se **ofrece un sello con un toque** que usa una clave idempotente por cita. Ningún sello se otorga dos veces por la misma cita y no existen puntos.
- **Dashboard de citas**: KPIs reales del día o del rango, con filtro por barbero.

**Activación:** el módulo está activo si `business.category = BARBERSHOP`, salvo que `BusinessSettings.appointmentsEnabled` lo anule de forma explícita (`true` en otra categoría, por ejemplo un salón de belleza, o `false` para apagarlo). Solo SUPER_ADMIN cambia la anulación en el MVP (D8).

**Modelo de datos propuesto** (todo con `business_id`, RLS `FORCE` y FKs compuestas `(id, business_id)`):

| Entidad | Campos clave |
|---|---|
| `Barber` | id, businessId, displayName, photoKey?, active, userId? (membresía del mismo negocio), sortOrder |
| `BarberSchedule` | barberId, weekday (0-6), startMinute, endMinute. Puede haber **varios bloques por día** (por ejemplo, almuerzo). |
| `BarberTimeOff` | barberId, startsAt, endsAt (timestamptz), reason? |
| `Service` | id, businessId, name, description?, durationMin (5-480), priceCents (≥0), active, sortOrder |
| `Appointment` | id, businessId, barberId, serviceId, profileId?, contactName, contactPhone?, startsAt, endsAt, status, notes?, createdById, cancelledReason?, version |
| `AppointmentEvent` | appointmentId, fromStatus, toStatus, fromStartsAt?, toStartsAt?, actorId, at (historial: cambios de estado y reprogramaciones) |
| `Visit` | id, businessId, profileId?, appointmentId? (**único**), barberId?, serviceId?, occurredAt, source (APPOINTMENT \| WALK_IN), stampTransactionId? (**único**), registeredById |

`Appointment.serviceId` guarda además una copia de la duración y el precio del servicio al momento de reservar (`durationMin`, `priceCents`). Así, si el dueño edita el catálogo, el historial no cambia.

### 1.2 Historias de usuario

| ID | Como… | Quiero… | Para… |
|---|---|---|---|
| CIT-01 | dueño | dar de alta, editar y desactivar barberos | que la agenda refleje a mi equipo real |
| CIT-02 | dueño | definir el horario semanal de cada barbero (con pausas) | que solo se ofrezcan horas reales |
| CIT-03 | dueño | registrar días libres o vacaciones de un barbero | que no se le agenden citas esos días |
| CIT-04 | dueño | administrar servicios con duración y precio | que la cita ocupe el tiempo correcto |
| CIT-05 | recepcionista o barbero | ver la agenda del día, por barbero o de todos | saber quién viene y cuándo |
| CIT-06 | recepcionista | crear una cita en menos de 20 s desde el celular | atender por teléfono o WhatsApp sin fricción |
| CIT-07 | recepcionista | buscar un cliente existente por nombre o teléfono, o escribir solo nombre y teléfono | agendar aunque el cliente no tenga tarjeta |
| CIT-08 | recepcionista | ver solo los horarios libres del barbero elegido | no generar choques |
| CIT-09 | recepcionista | reprogramar o cancelar con motivo | mantener la agenda limpia y trazable |
| CIT-10 | recepcionista | marcar una cita como Confirmada | saber quién confirmó |
| CIT-11 | barbero | marcar la cita como Completada al terminar | registrar la asistencia |
| CIT-12 | barbero | dar el sello con un toque al completar | premiar la visita sin escanear el QR |
| CIT-13 | recepcionista | marcar "No asistió" después de la hora | medir ausencias |
| CIT-14 | recepcionista | registrar una visita sin cita (walk-in) | contar todas las visitas |
| CIT-15 | dueño | ver los KPIs del día y del rango, filtrables por barbero | entender la ocupación y las ausencias |
| CIT-16 | barbero con usuario | ver solo mis citas | organizar mi día (P1) |
| CIT-17 | recepcionista | vincular una cita walk-in a un cliente que se registró después | que la visita cuente en su historial (P1) |
| CIT-18 | recepcionista | abrir un recordatorio de la cita por WhatsApp (wa.me) | reducir las ausencias (P1, usa el módulo 2) |

### 1.3 Reglas de negocio

**Activación y acceso**
- CIT-RN-01: Las rutas y acciones de citas responden `NOT_FOUND` si el módulo no está activo para el negocio. Se valida en el servicio, no solo en la navegación.
- CIT-RN-02: Un negocio SUSPENDED o ARCHIVED no puede crear ni modificar citas (es la misma regla que para sellar).

**Barberos y servicios**
- CIT-RN-03: Un barbero inactivo no aparece para nuevas citas. Sus citas futuras se conservan y la UI avisa: "Este barbero tiene N citas futuras". Para desactivarlo hay que confirmar.
- CIT-RN-04: Barberos y servicios **no se borran** si tienen citas o visitas: solo se desactivan. Se pueden borrar si no tienen historial.
- CIT-RN-05: La duración del servicio va de 5 a 480 min, en múltiplos de 5. El precio es ≥ 0, en centavos de `business.currency` (CRC por defecto). El precio es informativo: el MVP no cobra.
- CIT-RN-06: Un bloque de horario cumple `startMinute < endMinute`. Los bloques del mismo día no se solapan. Todos los horarios están en `business.timezone`.

**Disponibilidad**
- CIT-RN-07: Un horario está disponible si [inicio, inicio + duración) cumple todo lo siguiente: (a) cae dentro de un bloque del horario semanal del barbero ese día, (b) no se cruza con un `BarberTimeOff`, (c) no se solapa con otra cita del barbero en estado PENDING, CONFIRMED o COMPLETED.
- CIT-RN-08: La rejilla de horarios va de 15 en 15 minutos. Se muestran solo horas futuras (hoy: desde ahora redondeado al siguiente múltiplo de 15).
- CIT-RN-09: **El solapamiento nunca se permite**, ni siquiera forzando la cita. Se garantiza en la base de datos con una exclusion constraint `EXCLUDE USING gist (barber_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE status IN ('PENDING','CONFIRMED','COMPLETED')` (requiere `btree_gist`; si el Postgres embebido no la trae, la alternativa es bloquear la fila del barbero con `FOR UPDATE` y validar en el servicio). Va en una migración SQL escrita a mano.
- CIT-RN-10: Agendar **fuera de horario** (no fuera de solapamiento) se permite con la confirmación explícita "Fuera del horario de {barbero}". Se audita con `outOfSchedule=true`.
- CIT-RN-11: Ventana de reserva: de hoy a 60 días adelante. No se crean citas en el pasado; para el pasado se usa "Registrar visita" (CIT-14).

**Estados** (`PENDING` Pendiente, `CONFIRMED` Confirmada, `COMPLETED` Completada, `CANCELLED` Cancelada, `NO_SHOW` No asistió)

| Desde \ Hacia | CONFIRMED | COMPLETED | CANCELLED | NO_SHOW | Reprogramar |
|---|---|---|---|---|---|
| PENDING | ✔ | ✔ (desde 30 min antes del inicio) | ✔ (motivo opcional) | ✔ (desde inicio + 15 min) | ✔ |
| CONFIRMED | n/a | ✔ (desde 30 min antes del inicio) | ✔ | ✔ (desde inicio + 15 min) | ✔ (vuelve a PENDING) |
| COMPLETED | ✘ | n/a | ✘ | ✘ | ✘ |
| CANCELLED | ✘ | ✘ | n/a | ✘ | ✘ (se crea una cita nueva) |
| NO_SHOW | ✘ | ✔ **solo el mismo día de negocio** (llegó tarde) | ✘ | n/a | ✘ |

- CIT-RN-12: Las transiciones no listadas se rechazan con `PRECONDITION`. Toda transición escribe un `AppointmentEvent` y una auditoría. La función `canTransition(from, to, startsAt, now, tz)` va en `appointments/domain.ts` y tiene pruebas unitarias.
- CIT-RN-13: Cada transición usa **concurrencia optimista** (`version`). Si dos personas cambian la misma cita, la segunda recibe "La cita cambió, recargá".
- CIT-RN-14: Reprogramar cambia `startsAt` y `endsAt` (y opcionalmente el barbero o el servicio). Revalida la disponibilidad y, si la cita estaba CONFIRMED, la devuelve a PENDING porque hay que reconfirmar. No crea una cita nueva.
- CIT-RN-15: COMPLETED es terminal. Si alguien la marcó por error, un OWNER o MANAGER puede **anular la asistencia** dentro de las 24 h. Eso no borra nada: cambia la visita a `voidedAt` y deja un evento. Si se había dado sello, la anulación **no** lo revierte de forma automática: la UI enlaza al ajuste manual de sellos existente (`stamp:adjust`, con motivo).

**Asistencia (visita)**
- CIT-RN-16: Completar una cita crea **exactamente una** `Visit` (`appointmentId` es único) en la misma transacción, con `occurredAt = now()`.
- CIT-RN-17: Una visita walk-in se registra con el barbero y el servicio (opcional), un cliente (opcional) y `occurredAt` (por defecto ahora, como mucho 7 días atrás).
- CIT-RN-18: Las visitas sin `profileId` cuentan en los KPIs de visitas, pero **no** como clientes recurrentes ni en los segmentos del módulo 2.

**Integración con sellos** (sin puntos y sin recompensas duplicadas)
- CIT-RN-19: **Recomendación: modo configurable `appointmentStampMode` = `OFF | OFFER | AUTO`, con `OFFER` por defecto** (D3).
  - `OFFER`: al completar la cita, la pantalla muestra "Sumar sello a {cliente}" (un toque). Es el default porque mantiene el control humano, igual que hoy con el QR.
  - `AUTO` (P1): el sello se intenta en la misma transacción que la visita.
  - `OFF`: solo se registra la visita.
- CIT-RN-20: El sello por cita **reutiliza `addStamp`** con la clave idempotente determinística `appt_{appointmentId sin guiones}` (37 caracteres, válida para la regex actual). Repetir el toque, hacer doble clic o pasar de OFFER a AUTO nunca produce un segundo sello por la misma cita. `Visit.stampTransactionId` guarda el vínculo.
- CIT-RN-21: Para el sello se elige una tarjeta así: si el perfil tiene **una sola** tarjeta ACTIVE en un programa ACTIVE, se usa esa. Si tiene varias, se elige entre ellas (se recuerda la última elegida). Si no tiene ninguna, se muestra "Este cliente no tiene tarjeta: mostrale el QR de registro" y no se crea una tarjeta de forma automática.
- CIT-RN-22: Todas las reglas del sello siguen vigentes (cooldown, `maxStampsPerDay`, recompensa pendiente, vigencia). Si el sello se rechaza, **la cita igual queda COMPLETED** y la UI muestra el motivo (`STAMP_DENIAL_MESSAGE`).
- CIT-RN-23: **Doble sello por cita y QR.** Si la visita de hoy ya tiene sello, la pantalla Escanear muestra el aviso "Ya recibió sello por su cita de hoy ({hora})", que se puede ignorar. Recomendación al dueño, en el asistente de programa de barbería: `maxStampsPerDay = 1`, que es la barrera dura que ya existe.
- CIT-RN-24: Completar una cita **no** canjea recompensas. Si tras el sello hay una recompensa AVAILABLE, se muestra un enlace al canje existente.

**KPIs** (en `business.timezone`, en el rango y con el barbero filtrado)
- CIT-RN-25: "Citas de hoy" = citas con `startsAt` en el día de negocio, en cualquier estado salvo CANCELLED.
- CIT-RN-26: "Pendientes" = PENDING + CONFIRMED con `startsAt` ≥ inicio del rango. Se separa "por confirmar" (PENDING).
- CIT-RN-27: "Completadas", "Canceladas" y "No asistió" = conteo por estado de las citas con `startsAt` en el rango.
- CIT-RN-28: "Tasa de no asistencia" = NO_SHOW / (COMPLETED + NO_SHOW). Si el denominador es menor que 5, se muestra "—" para evitar porcentajes engañosos.
- CIT-RN-29: "Visitas" = `Visit` no anuladas con `occurredAt` en el rango (con y sin cita).
- CIT-RN-30: "Clientes recurrentes (citas)" = perfiles con ≥ 2 visitas en días distintos dentro del rango (mínimo 30 días). La métrica actual del dashboard (basada en sellos) **se mantiene** con su etiqueta. No se mezclan.
- CIT-RN-31: "Ocupación" (P1) = minutos reservados (sin contar CANCELLED) / minutos de horario disponible.

### 1.4 Criterios de aceptación

- **CA-CIT-01** Dado un negocio con categoría CAFE sin anulación, cuando un OWNER abre `/panel/{slug}/agenda`, entonces recibe 404 y la navegación no muestra "Agenda".
- **CA-CIT-02** Dado un barbero con horario lunes 9:00-12:00 y 13:00-18:00 y un servicio de 30 min, cuando pido la disponibilidad del lunes, entonces no se ofrecen 11:45 ni 12:00-12:59, y sí 13:00.
- **CA-CIT-03** Dada una cita CONFIRMED de 10:00 a 10:30, cuando otra persona intenta agendar con el mismo barbero de 10:15 a 10:45 (incluso con dos solicitudes simultáneas), entonces exactamente una tiene éxito y la otra recibe "Ese horario ya no está disponible".
- **CA-CIT-04** Dada una cita PENDING a las 15:00, cuando a las 15:05 alguien la marca "No asistió", entonces se rechaza. A las 15:16 se acepta.
- **CA-CIT-05** Dada una cita NO_SHOW de hoy, cuando la marco Completada, entonces se acepta y se crea una visita. Si es de ayer, se rechaza.
- **CA-CIT-06** Dada una cita completada con modo OFFER y un cliente con una tarjeta activa, cuando toco "Sumar sello" dos veces o en dos dispositivos, entonces existe un solo `stamp_transaction` con la clave `appt_…` y un solo `wallet_sync_event` nuevo.
- **CA-CIT-07** Dado un programa con `maxStampsPerDay = 1` y un cliente que ya recibió sello hoy por QR, cuando completo su cita y toco "Sumar sello", entonces la cita queda COMPLETED, no se suma el sello y veo "Se alcanzó el máximo de sellos por día".
- **CA-CIT-08** Dada una cita con `contactName` y `contactPhone` y sin perfil, cuando la completo, entonces se crea la visita sin cliente y no se ofrece el sello.
- **CA-CIT-09** Dado un EMPLOYEE, cuando intenta crear un barbero o un servicio, entonces recibe FORBIDDEN. Dado un usuario de otro negocio, cuando intenta acceder a una cita por su ID, entonces recibe NOT_FOUND.
- **CA-CIT-10** Dadas 3 citas hoy (1 completada, 1 cancelada, 1 no asistió), cuando abro el dashboard filtrado por ese barbero, entonces veo Hoy = 2, Completadas = 1, Canceladas = 1, No asistió = 1 y Visitas = 1.
- **CA-CIT-11** Dada una cita CONFIRMED, cuando la reprogramo a otra hora libre, entonces queda PENDING con el nuevo horario y el historial muestra el horario anterior y el nuevo.
- **CA-CIT-12** En un celular de 360 px, desde la agenda, puedo crear una cita para un cliente existente con 4 toques más la búsqueda (barbero, servicio, hora, guardar).

### 1.5 Flujos de usuario

**F-CIT-1 Cita rápida (móvil)**
1. En la Agenda (hoy) se toca el botón flotante "+ Cita".
2. Paso único en una hoja inferior: **Cliente** (buscador por nombre o teléfono; si no aparece, "Sin tarjeta: nombre + teléfono"), **Servicio** (chips; el último usado va primero), **Barbero** (chips; "Cualquiera" elige el primero libre) y **Hora** (chips de horas libres de hoy, con el selector de fecha arriba).
3. "Guardar". La cita queda PENDING, o CONFIRMED si se marcó la casilla "Ya confirmó" (activada por defecto cuando el cliente está presente o en la llamada).
4. Toast "Cita agendada · {hora} con {barbero}" con la acción "Recordar por WhatsApp" (P1).

**F-CIT-2 Atender una cita**
Se toca la cita en la agenda y se abre un detalle con acciones según el estado: [Confirmar] [Completar] [No asistió] [Reprogramar] [Cancelar]. Al tocar "Completar" se muestra la confirmación "Visita registrada" y, en modo OFFER con un cliente que tiene tarjeta, el botón grande **"Sumar sello (3/10 → 4/10)"** con el secundario "Ahora no". Si la tarjeta se completa, se muestra "Recompensa disponible" con un enlace al canje.

**F-CIT-3 Walk-in**
"+ Visita" → barbero, servicio y cliente opcional → "Registrar" → ofrecer sello (igual que en F-CIT-2).

**F-CIT-4 Configuración (OWNER/MANAGER)**
Configuración → Barbería: Barberos (lista, alta, activo o inactivo, horario por día con "copiar a todos los días hábiles", días libres) · Servicios · Reglas (modo de sello, gracia para "No asistió" fija en 15 min en el MVP).

**Navegación:** en un negocio de barbería, la barra inferior queda como Inicio · Agenda · **Escanear** (centro) · Clientes · Reportes. "QR" pasa al menú lateral.

### 1.6 Casos excepcionales

| Caso | Comportamiento |
|---|---|
| Dos recepcionistas reservan el mismo horario | Lo impide la constraint de BD. La segunda recibe "Ese horario ya no está disponible" y la lista de horas se refresca. |
| Se edita el horario de un barbero con citas futuras fuera del nuevo horario | Se permite. Se listan las citas afectadas ("3 citas quedan fuera de horario") para reprogramarlas. No se cancelan solas. |
| Se agrega un día libre sobre citas existentes | Igual: se permite y se muestran las citas afectadas. |
| Se desactiva un servicio con citas futuras | Las citas lo conservan (copia). No se ofrece en citas nuevas. |
| Cambio de horario de verano | Costa Rica no lo usa, pero se calcula con la zona IANA del negocio. Pruebas con una zona que sí lo tenga. |
| El cliente fue anonimizado | Las citas pasadas muestran "Cliente eliminado" y se borran `contactName` y `contactPhone` de sus citas (la anonimización debe incluir las citas). |
| Se completa una cita de un cliente cuya tarjeta venció | La visita se registra. El sello se rechaza con "La tarjeta venció" y se ofrece emitir una nueva por el flujo actual. |
| Sin conexión | No hay modo offline en el MVP. Las acciones fallan con un mensaje claro y la clave de idempotencia permite reintentar sin duplicar. |
| Barbero vinculado a un usuario revocado | El barbero sigue existiendo y se rompe el vínculo `userId` (SetNull). |
| Cita de más de un día o que cruza la medianoche | No se permite: la duración máxima es de 480 min y debe terminar el mismo día de negocio. |

### 1.7 Requisitos del MVP (módulo 1)

1. Activación por categoría y permisos nuevos (§0.1).
2. CRUD de barberos (activo o inactivo), horario semanal con bloques y días libres.
3. CRUD de servicios.
4. Agenda de **día** con filtro por barbero, creación rápida, edición, reprogramación y cancelación, con disponibilidad y la constraint de solapamiento.
5. Estados y transiciones (§1.3) con historial y auditoría.
6. Visitas (con cita y walk-in).
7. Sello con un toque (modo `OFFER`) con clave idempotente por cita.
8. Dashboard de citas: Hoy, Pendientes, Completadas, Canceladas, No asistió, Visitas y Recurrentes, con filtro de fecha y barbero.
9. Pruebas: unitarias (transiciones y disponibilidad), de integración (RLS e IDOR de las tablas nuevas, solapamiento concurrente, idempotencia del sello por cita) y E2E (crear cita, completar y sellar).

### 1.8 Mejoras futuras (módulo 1)

Vista de semana · modo `AUTO` · "Mis citas" para barberos con usuario · vincular un walk-in a un perfil · recordatorio por wa.me (P1) y por Cloud API (P2) · **reserva pública online** desde `/n/[slug]` (requiere antispam y confirmación) · ocupación y desempeño por barbero · comisiones · depósito o pago anticipado · lista de espera · política de no-shows (por ejemplo, exigir confirmación tras 2 ausencias) · varias sucursales · clientes identificados solo por teléfono (D1).

---

## 2. Módulo 2: Promociones y WhatsApp

### 2.1 Descripción funcional

El dueño crea **promociones** (una oferta con beneficio, vigencia y condiciones), elige un **segmento** de clientes calculado con datos reales, redacta un **mensaje** con variables, lo previsualiza y lo envía:

- **Modalidad 1 (MVP): envío manual asistido.** SelloClub prepara la lista de destinatarios y, para cada uno, un enlace `https://wa.me/<E.164>?text=<mensaje>`. El usuario lo abre, envía desde su propio WhatsApp y **confirma a mano** "Lo envié". SelloClub **no puede saber** si el mensaje salió, se entregó o se leyó, y las métricas lo dicen así.
- **Modalidad 2 (P2): automatizada con la WhatsApp Business Cloud API oficial.** Usa plantillas aprobadas por Meta, opt-in previo, webhooks de estado (enviado, entregado, leído, fallido) y bajas automáticas. Requiere credenciales, tiene costo por mensaje y depende de una decisión comercial (D7).

Las dos modalidades exigen el **consentimiento específico para WhatsApp** (§2.3, PRO-RN-20 en adelante), con límite de frecuencia, deduplicación y auditoría.

**Tipos de promoción.** Se separan el *beneficio* y la *audiencia* para no duplicar conceptos. En la UI se muestran los 6 tipos pedidos como **plantillas** que preconfiguran beneficio y segmento:

| Tipo en la UI | Beneficio | Segmento sugerido | Datos |
|---|---|---|---|
| Porcentual | `PERCENT` (1-100) | cualquiera | **Nuevo**: valor del beneficio |
| Monto fijo | `FIXED_AMOUNT` (centavos, moneda del negocio) | cualquiera | **Nuevo**: valor del beneficio |
| Frecuencia | `CUSTOM` o `PERCENT` | Frecuentes o N visitas | **Reutiliza** `stamp_transactions` y `Visit` |
| Inactivos ("te extrañamos") | cualquiera | Inactivos | **Reutiliza** la última actividad (sellos y visitas) |
| Cumpleaños | cualquiera | Cumpleaños | **Nuevo y no existe**: cumpleaños (día y mes) con su consentimiento. Queda en **P2**. |
| Personalizada | `CUSTOM` (texto libre, máx. 120) | cualquiera | Nuevo: texto |

**Modelo de datos propuesto:**

| Entidad | Campos clave |
|---|---|
| `Promotion` | id, businessId, name, description?, benefitType (PERCENT \| FIXED_AMOUNT \| CUSTOM), benefitValue?, benefitText?, terms?, startsAt, endsAt?, status (DRAFT \| ACTIVE \| PAUSED \| ENDED), template (tipo en la UI), createdById |
| `Campaign` | id, businessId, promotionId, segment (enum + `params` JSON validado con Zod), messageTemplate, channel (WHATSAPP_MANUAL \| WHATSAPP_API), status (DRAFT \| PREPARED \| CLOSED), preparedAt, preparedById |
| `CampaignRecipient` | campaignId, profileId, phoneE164, renderedMessage, status (PENDING \| OPENED \| MARKED_SENT \| SKIPPED \| EXCLUDED), openedAt?, markedSentAt?, markedById?, excludedReason?. Únicos: `(campaignId, profileId)` y `(campaignId, phoneE164)`. |
| `MarketingConsent` | profileId, channel (WHATSAPP \| EMAIL), status (GRANTED \| REVOKED), grantedAt?, grantSource, consentTextVersion, phoneE164 (el número consentido), revokedAt?, revokeSource?. Único `(profileId, channel)`. |
| `ConsentEvent` | append-only: profileId, channel, action (GRANT \| REVOKE \| EXCLUDE \| UNEXCLUDE), source, textVersion?, actorType y actorId, ip?, at |
| `ContactExclusion` | businessId, phoneE164, reason, createdById, at. Lista "no contactar" que sobrevive a nuevos registros. |
| `CustomerBusinessProfile.phoneE164` | Columna nueva normalizada. `phone` se conserva tal como lo escribió el cliente. |

### 2.2 Historias de usuario

| ID | Como… | Quiero… | Para… |
|---|---|---|---|
| PRO-01 | dueño | crear una promoción en borrador con beneficio, vigencia y condiciones | prepararla sin publicarla |
| PRO-02 | dueño | activar, pausar y finalizar promociones | controlar cuándo están vigentes |
| PRO-03 | dueño | elegir un tipo (porcentual, fijo, frecuencia, inactivos, personalizada) | empezar más rápido |
| PRO-04 | dueño | elegir un segmento y ver cuántos clientes **contactables** hay | saber el alcance real antes de escribir |
| PRO-05 | dueño | ver por qué se excluye a algunos (sin consentimiento, sin teléfono válido, límite de frecuencia, baja) | entender la diferencia entre el segmento y los contactables |
| PRO-06 | dueño | redactar el mensaje con variables y verlo con datos de un cliente real | evitar errores |
| PRO-07 | dueño | recibir errores si uso una variable inválida o falta un dato | no mandar "Hola {nombre_cliente}" |
| PRO-08 | dueño | preparar el envío y recorrer la lista abriendo WhatsApp uno a uno | enviar desde mi número sin copiar y pegar |
| PRO-09 | dueño | marcar "Lo envié" o "Saltar" en cada cliente | llevar un control honesto |
| PRO-10 | dueño | ver las métricas de la campaña (preparados, abiertos, marcados como enviados, saltados) | saber cuánto avancé |
| PRO-11 | cliente | aceptar recibir promociones por WhatsApp al registrarme, con una casilla clara y desmarcada | decidir de forma informada |
| PRO-12 | cliente | retirar mi consentimiento desde "Mis tarjetas" o respondiendo BAJA | dejar de recibir mensajes |
| PRO-13 | recepcionista | registrar la baja de un cliente que lo pide en persona o por WhatsApp | cumplir su pedido de inmediato |
| PRO-14 | dueño | que el sistema me impida contactar al mismo cliente demasiadas veces | no saturar ni arriesgar mi número |
| PRO-15 | dueño | ver el historial de consentimiento de un cliente | demostrar el consentimiento si me lo piden |
| PRO-16 | dueño | registrar que un cliente usó la promoción (P1) | medir la conversión real |
| PRO-17 | dueño | enviar de forma automática por la API oficial con plantilla aprobada (P2) | escalar sin hacerlo a mano |
| PRO-18 | cliente | dar mi cumpleaños (día y mes) de forma opcional (P2) | recibir un beneficio de cumpleaños |

### 2.3 Reglas de negocio

**Ciclo de vida de la promoción**
- PRO-RN-01: Transiciones: DRAFT → ACTIVE, ACTIVE ⇄ PAUSED, ACTIVE o PAUSED → ENDED. ENDED es terminal. Cualquier promoción (en cualquier estado) se puede duplicar como borrador nuevo (revisión de INC-08). Solo un DRAFT se puede editar libremente. En ACTIVE o PAUSED solo cambian la descripción, las condiciones y `endsAt` (que solo se puede extender).
- PRO-RN-02: Una promoción pasa a ENDED sola al llegar a `endsAt`. Se **calcula al leer** (`effectiveStatus`), sin un cron, siguiendo el patrón de vencimiento perezoso de tarjetas y recompensas.
- PRO-RN-03: Solo se preparan campañas de promociones en estado efectivo ACTIVE. Pausar o finalizar una promoción **bloquea** que se marquen más envíos en sus campañas preparadas. Los ya marcados se conservan.
- PRO-RN-04: `PERCENT` va de 1 a 100 y es entero. `FIXED_AMOUNT` es > 0 en la moneda del negocio. `CUSTOM` requiere `benefitText`. `startsAt < endsAt` si hay fin.

**Segmentos** (todos en `business.timezone`, siempre **excluyendo perfiles anonimizados**). Se define **actividad** como un día de negocio con al menos un `stamp_transaction` de tipo STAMP o al menos una `Visit` no anulada del perfil.

| Segmento | Definición exacta | Parámetros (default) |
|---|---|---|
| `ALL` Todos los elegibles | Todos los perfiles del negocio | n/a |
| `FREQUENT` Frecuentes | ≥ F días de actividad en los últimos D días | F = 3, D = 90 |
| `NEW` Nuevos | `profile.createdAt` dentro de los últimos D días | D = 30 |
| `INACTIVE` Inactivos | Última actividad (o `createdAt` si no tiene actividad) anterior a hoy − D días | D = 45 |
| `MIN_VISITS` N visitas | ≥ N días de actividad en los últimos D días | N = 5, D = 180 |
| `NEAR_REWARD` Cerca de la recompensa | Tiene una tarjeta ACTIVE en un programa ACTIVE, sin recompensa AVAILABLE, con `0 < stampsRequired − stampCount ≤ K` | K = 2 |
| `REWARD_AVAILABLE` Con premio sin canjear (extra, datos reales) | Tiene una recompensa AVAILABLE no vencida | n/a |
| `BIRTHDAY` Cumpleaños (**P2**) | Su cumpleaños (día y mes) cae en los próximos D días | D = 7 |

- PRO-RN-05: **Segmento ≠ contactables.** Contactables = segmento ∩ consentimiento WHATSAPP GRANTED ∩ `phoneE164` válido e igual al número consentido ∩ fuera de `ContactExclusion` ∩ dentro del límite de frecuencia (PRO-RN-25). La UI siempre muestra los dos números y el desglose de exclusiones.
- PRO-RN-06: El conteo del segmento es **en vivo** mientras se redacta. Al preparar la campaña se **congela** la lista en `CampaignRecipient` (snapshot) y no se recalcula.
- PRO-RN-07: Las funciones de segmento son SQL dentro de `withTenant` y tienen una prueba de integración por segmento con datos en los bordes (día D exacto, perfil anonimizado, tarjeta con recompensa pendiente).

**Compositor y variables**
- PRO-RN-08: Variables permitidas: `{nombre_cliente}` (primer nombre de `displayName`), `{nombre_negocio}`, `{nombre_promocion}`, `{fecha_vencimiento}` (`endsAt` con formato `d 'de' MMMM` en la zona del negocio), `{beneficio}` (por ejemplo "15 % de descuento", "₡2 000 de descuento" o `benefitText`). Cualquier otra `{...}` es un **error de validación**.
- PRO-RN-09: Si el mensaje usa `{fecha_vencimiento}` y la promoción no tiene `endsAt`, se produce un error: "Esta promoción no vence: quita {fecha_vencimiento} o agrega una fecha de fin" (en "tú", revisión de INC-10).
- PRO-RN-10: Largo máximo de 600 caracteres renderizados (margen para la URL de wa.me). No se permiten mensajes vacíos ni solo variables.
- PRO-RN-11: Se agrega siempre un **pie no editable**: "Responde BAJA si no quieres recibir más promociones de {nombre_negocio}." (modo manual; en "tú", revisión de INC-10) o el botón de baja de la plantilla (modo API).
- PRO-RN-12: La vista previa usa un cliente contactable real del segmento (o datos de ejemplo si hay 0) y muestra el contador de caracteres.
- PRO-RN-13: Al renderizar se escapan los saltos de línea y los caracteres especiales para la URL (`encodeURIComponent`). El nombre del cliente se trunca a 40 caracteres y se quitan caracteres de control.

**Envío manual asistido (modalidad 1)**
- PRO-RN-14: "Preparar envío" crea los `CampaignRecipient` (PENDING) con el mensaje ya renderizado. Requiere `campaign:send` y está limitado a **100 destinatarios por campaña** en el MVP (los demás se pueden preparar en otra campaña). La idea es proteger el número del negocio: los envíos masivos desde una cuenta personal provocan reportes y bloqueos de WhatsApp.
- PRO-RN-15: Tocar "Abrir WhatsApp" registra `OPENED` (con fecha y hora; no cambia si ya estaba) y abre el enlace en una pestaña nueva. **Abrir no cuenta como enviado.**
- PRO-RN-16: "Lo envié" pasa a `MARKED_SENT` y "Saltar" a `SKIPPED`. Los dos son **individuales**: no existe "marcar todos como enviados". Se pueden deshacer en los 10 minutos siguientes.
- PRO-RN-17: Solo se puede marcar `MARKED_SENT` un destinatario que pasó por `OPENED`. Así se evita registrar envíos sin haber abierto el chat.
- PRO-RN-18: Antes de abrir el enlace se **revalida** el consentimiento y la exclusión. Si el cliente se dio de baja después de preparar la campaña, pasa a `EXCLUDED` y no se abre el enlace.
- PRO-RN-19: Las etiquetas de métricas en el modo manual son fijas: **"Preparados"**, **"Abiertos en WhatsApp"**, **"Marcados como enviados (confirmado por vos)"** y **"Saltados / excluidos"**. Están **prohibidas** las palabras "entregados", "leídos" y "enviados" sin calificar en el modo manual.

**Consentimiento** (Ley 8968 de Costa Rica y política de opt-in de WhatsApp Business; requiere revisión legal, ver D11)
- PRO-RN-20: El consentimiento para WhatsApp debe ser **expreso, informado, específico y separado** de los términos: una casilla **desmarcada** con el texto versionado "Acepto recibir promociones de {negocio} por WhatsApp al {teléfono}. Puedo darme de baja cuando quiera." Si se marca, el teléfono es obligatorio. El `marketingOptIn` genérico actual ("novedades") **no equivale** al consentimiento para WhatsApp (D4).
- PRO-RN-21: Cada alta guarda la fecha y hora, el origen (`JOIN_FORM`, `CUSTOMER_PORTAL`; P1 `STAFF_RECORDED`), la versión del texto, el número consentido, la IP o el actor y un `ConsentEvent`.
- PRO-RN-22: **Retiro del consentimiento:** el cliente lo hace desde "Mis tarjetas" (un toque, sin pedir motivo); el personal con `consent:manage` lo registra a pedido del cliente (incluye "respondió BAJA"); en el modo API (P2) lo procesa el webhook. El retiro tiene efecto **inmediato** y nunca se revierte solo.
- PRO-RN-23: **Exclusión (no contactar):** el OWNER o MANAGER puede bloquear un número aunque haya consentimiento. Volver a registrarse no reactiva el consentimiento si hubo una baja: el cliente debe marcar de nuevo la casilla, y eso queda como un evento nuevo.
- PRO-RN-24: Si el cliente cambia el teléfono, el consentimiento anterior **no** se traslada al número nuevo: el estado pasa a REVOKED con `revokeSource = PHONE_CHANGED`.
- PRO-RN-25: **Límite de frecuencia** por negocio y cliente: como máximo **2 mensajes de marketing cada 30 días** y con al menos **7 días** entre uno y otro. Cuenta lo `MARKED_SENT` (manual) o lo `sent` (API). Lo configura el OWNER solo hacia abajo en el MVP.
- PRO-RN-26: **Deduplicación:** una persona recibe un mensaje por campaña. Si dos perfiles comparten el número, se envía uno solo (al perfil más reciente). Si un cliente tiene varias tarjetas, igual cuenta como un solo destinatario.
- PRO-RN-27: La anonimización revoca todos los consentimientos y saca al cliente de las campañas PENDING. La exportación de datos del cliente incluye los `ConsentEvent` y los mensajes preparados para él (derecho de acceso).
- PRO-RN-28: Se auditan la creación, activación, pausa y fin de promociones, la preparación de campañas, cada marca de enviado o saltado y cada cambio de consentimiento o exclusión.
- PRO-RN-29: Horario de contacto: en el modo manual, si se intenta abrir WhatsApp entre las 20:00 y las 8:00 (zona del negocio), aparece un aviso que se puede ignorar. En el modo API los envíos programados solo salen entre las 8:00 y las 20:00.

**WhatsApp Cloud API (modalidad 2, P2)**
- PRO-RN-30: Cada negocio conecta **su propia** cuenta de WhatsApp Business (WABA) y su número mediante Embedded Signup. SelloClub actúa como proveedor tecnológico y **no** envía desde un número compartido de la plataforma (D7).
- PRO-RN-31: Los mensajes iniciados por el negocio usan **plantillas de categoría Marketing aprobadas por Meta**. Las variables del compositor se mapean a parámetros de la plantilla. El texto libre solo se permite dentro de la ventana de atención de 24 h.
- PRO-RN-32: El envío se hace por un **outbox con worker** (el mismo patrón que `wallet_sync_events`: reintentos, backoff y estado DEAD). Los estados `sent`, `delivered`, `read` y `failed` llegan por webhook firmado. **Solo en el modo API** se muestran "Entregados" y "Leídos".
- PRO-RN-33: Las credenciales y tokens se guardan solo en el servidor y cifrados. Sin credenciales, la UI muestra "WhatsApp automático no configurado" y no ofrece el modo (la misma regla que con los wallets). Nunca se afirma que funciona sin haberlo verificado contra Meta.

**Dashboard (solo con datos reales)**
- PRO-RN-34: Métricas permitidas en el MVP: promociones activas; contactables con WhatsApp / clientes con teléfono / clientes totales; por campaña, preparados, abiertos, marcados como enviados, saltados y excluidos; bajas en el período.
- PRO-RN-35: P1: "Volvieron en los 14 días siguientes" = destinatarios `MARKED_SENT` con actividad posterior en ≤ 14 días. Se etiqueta como **"correlación, no necesariamente por la promoción"**. "Usos de la promoción" solo si se registra el uso (PRO-16).
- PRO-RN-36: No se muestran ingresos ni ROI: no hay datos de venta.

### 2.4 Criterios de aceptación

- **CA-PRO-01** Dada una promoción DRAFT con PERCENT = 0, cuando la guardo, entonces veo "El porcentaje debe estar entre 1 y 100".
- **CA-PRO-02** Dada una promoción ACTIVE con `endsAt` ayer, cuando abro la lista, entonces aparece como "Finalizada" y no puedo preparar campañas con ella.
- **CA-PRO-03** Dados 10 clientes del segmento Inactivos (4 con consentimiento WhatsApp, 1 de ellos excluido, 1 con teléfono inválido), cuando veo el conteo, entonces dice "Segmento: 10 · Contactables: 2" y el desglose suma 8 excluidos con sus motivos.
- **CA-PRO-04** Dado un cliente con tarjeta 8/10 y K = 2, entonces está en "Cerca de la recompensa". Con 10/10 y la recompensa AVAILABLE no está, pero sí en "Con premio sin canjear".
- **CA-PRO-05** Dado un mensaje con `{descuento}`, cuando intento preparar el envío, entonces veo el error "Variable desconocida: {descuento}".
- **CA-PRO-06** Dado un destinatario PENDING, cuando toco "Lo envié" sin haber abierto WhatsApp, entonces la acción no está disponible.
- **CA-PRO-07** Dado un destinatario OPENED, cuando no confirmo nada, entonces las métricas lo cuentan en "Abiertos" y **no** en "Marcados como enviados".
- **CA-PRO-08** Dado un cliente que se dio de baja después de preparar la campaña, cuando toco "Abrir WhatsApp", entonces no se abre el enlace, el destinatario queda "Excluido: retiró consentimiento" y se crea un evento de auditoría.
- **CA-PRO-09** Dado un cliente con 2 mensajes marcados como enviados en los últimos 30 días, cuando preparo otra campaña, entonces queda excluido por "límite de frecuencia".
- **CA-PRO-10** Dados dos perfiles con el mismo `phoneE164` en el segmento, cuando preparo el envío, entonces se crea un solo destinatario.
- **CA-PRO-11** Dado un cliente que se registra con la casilla de WhatsApp marcada y sin teléfono, cuando envía el formulario, entonces ve "Indicá tu número de WhatsApp para recibir promociones".
- **CA-PRO-12** Dado un cliente con consentimiento, cuando lo retira desde "Mis tarjetas", entonces el estado pasa a REVOKED con su `ConsentEvent` y deja de ser contactable en todos los conteos.
- **CA-PRO-13** Dado un EMPLOYEE, cuando intenta preparar una campaña, entonces recibe FORBIDDEN. Dado un usuario de otro negocio, cuando accede a una campaña por su ID, entonces recibe NOT_FOUND.
- **CA-PRO-14** Dado el número "8888-1234" en un negocio de CR, entonces `phoneE164 = +50688881234` y el enlace es `https://wa.me/50688881234?text=…`.

### 2.5 Flujos de usuario

**F-PRO-1 Crear y lanzar (manual)**
1. Promociones → "+ Promoción" → elegir el tipo (tarjetas con ejemplo).
2. Beneficio, nombre, vigencia y condiciones → "Guardar borrador" → "Activar".
3. "Enviar por WhatsApp" → elegir el segmento (con parámetros) → se ven el conteo y los contactables con su desglose.
4. Redactar el mensaje (chips de variables que se insertan con un toque) → vista previa con un cliente real y el pie de baja → validación.
5. "Preparar envío (N)" → confirmar con la advertencia "Se enviará desde tu WhatsApp, uno por uno".

**F-PRO-2 Recorrer la lista (móvil)**
La lista muestra cada destinatario con nombre, número enmascarado (`+506 •••• 1234`) y estado. Se toca **"Abrir WhatsApp"**, se envía en la app y, al volver, la tarjeta del destinatario muestra **"¿Lo enviaste?" [Sí, lo envié] [Saltar]** y el foco pasa al siguiente. Arriba hay una barra de progreso: "12 de 40 marcados como enviados".

**F-PRO-3 Consentimiento**
- En el registro (`/n/[slug]`): la casilla nueva de WhatsApp (desmarcada) reemplaza a "novedades" para el canal WhatsApp. El teléfono es obligatorio solo si se marca.
- En "Mis tarjetas": la sección "Promociones por WhatsApp", con un interruptor y el historial.
- En el detalle del cliente (panel): el estado del consentimiento, su origen y fecha, el botón "Registrar baja" y "Excluir número" (OWNER/MANAGER).

**F-PRO-4 Cloud API (P2)**
Configuración → WhatsApp → "Conectar" (Embedded Signup) → elegir una plantilla aprobada → mapear las variables → programar el envío → ver los estados reales por webhook.

### 2.6 Casos excepcionales

| Caso | Comportamiento |
|---|---|
| Teléfono sin código de país | Se asume el país del negocio (CR: 8 dígitos → +506). Si queda ambiguo o inválido, se excluye con el motivo "teléfono inválido". |
| El cliente responde BAJA en WhatsApp (modo manual) | SelloClub no lo ve. El personal debe registrar la baja. En la lista de campaña se muestra el recordatorio: "Si alguien responde BAJA, registralo aquí". |
| El navegador bloquea la pestaña nueva | Se muestra el enlace como botón de respaldo y el estado queda OPENED solo al hacer clic. |
| WhatsApp no está instalado en el equipo | wa.me abre WhatsApp Web. No es un error del sistema. |
| El usuario marca enviados sin enviar | No se puede evitar en el modo manual. Por eso la métrica se etiqueta "confirmado por vos", con auditoría por usuario. |
| La promoción se edita después de preparar la campaña | Los mensajes ya renderizados no cambian (snapshot). Para reflejar un cambio de beneficio hay que preparar una campaña nueva. |
| Segmento con 0 contactables | Se bloquea "Preparar" y se muestra la sugerencia "Invitá a tus clientes a activar promociones por WhatsApp desde su tarjeta". |
| Un cliente con baja vuelve a registrarse sin marcar la casilla | Sigue REVOKED. |
| Promoción PAUSED con campaña a medias | "Abrir WhatsApp" queda deshabilitado con el aviso "La promoción está pausada". |
| Muchos clientes legados con `marketingOptIn = true` | Se tratan según D4. Por defecto **no** son contactables por WhatsApp. |

### 2.7 Requisitos del MVP (módulo 2)

1. **Consentimiento primero:** `MarketingConsent`, `ConsentEvent`, `ContactExclusion`, `phoneE164`, la casilla en el registro, el interruptor en "Mis tarjetas" y la baja o exclusión en el panel, más la exportación y la anonimización actualizadas.
2. CRUD de promociones con ciclo de vida (plantillas Porcentual, Monto fijo, Frecuencia, Inactivos y Personalizada).
3. Segmentos `ALL`, `FREQUENT`, `NEW`, `INACTIVE`, `MIN_VISITS`, `NEAR_REWARD` y `REWARD_AVAILABLE`, con conteo y desglose de contactables.
4. Compositor con variables, validación, vista previa y pie de baja.
5. Envío manual asistido con snapshot, OPENED, MARKED_SENT o SKIPPED, revalidación, límite de frecuencia y deduplicación.
6. Métricas de campaña con las etiquetas honestas de PRO-RN-19.
7. Pruebas: unitarias (render de variables, normalización E.164, reglas de frecuencia, transiciones de promoción), de integración (cada segmento, RLS e IDOR, revalidación por baja, deduplicación) y E2E (registro con consentimiento → campaña → marcar enviado).

### 2.8 Mejoras futuras (módulo 2)

Registro de uso de la promoción (PRO-16) y su conversión · "volvieron tras el mensaje" (correlación) · consentimiento registrado por el personal con confirmación del cliente · límites configurables · campaña programada · **cumpleaños** (día y mes, opcional, con finalidad explicada) · **Cloud API** con plantillas, webhooks y bajas automáticas · correo electrónico como segundo canal (`EMAIL`, ya contemplado en el enum) · pruebas A/B de mensajes · recordatorios de cita y de "premio sin canjear" automáticos.

---

## 3. Backlog priorizado (P0 = MVP · P1 = siguiente · P2 = futuro)

Incrementos pequeños, cada uno desplegable con sus pruebas, sin romper lo existente. Orden recomendado:

| # | Prio | Incremento | Historias | Depende de | Riesgo |
|---|---|---|---|---|---|
| **INC-01** | **P0** | **Catálogo de barbería:** activación del módulo, permisos nuevos, tablas `Barber` y `Service` con RLS, CRUD y entrada "Barbería" en Configuración | CIT-01, CIT-04 | n/a | Bajo |
| INC-02 | P0 | Horarios semanales y días libres, más la función pura `availableSlots()` con pruebas unitarias | CIT-02, CIT-03, CIT-08 | 01 | Bajo |
| INC-03 | P0 | Agenda de día con creación rápida, edición, reprogramación y cancelación, y la constraint de solapamiento (sin completar todavía) | CIT-05, 06, 07, 09 | 02 | Medio (concurrencia) |
| INC-04 | P0 | Estados, transiciones e historial, más la entidad `Visit` (completar, no asistió, walk-in) | CIT-10, 11, 13, 14 | 03 | Bajo |
| INC-05 | P0 | Sello con un toque al completar (`OFFER`, clave `appt_…`) y aviso en Escanear | CIT-12 | 04 | Medio (toca la ruta del sello, pero la reutiliza) |
| INC-06 | P0 | Dashboard de citas (KPIs con filtros) | CIT-15 | 04 | Bajo |
| INC-07 | P0 | **Consentimiento WhatsApp** (modelo, registro, portal, baja o exclusión, E.164, export y anonimización) | PRO-11, 12, 13, 15 | n/a (en paralelo a 01-06) | Medio (legal) |
| INC-08 | P0 | Promociones CRUD y ciclo de vida | PRO-01, 02, 03 | n/a | Bajo |
| INC-09 | P0 | Segmentos con conteo y desglose de contactables | PRO-04, 05 | 07, 08 | Medio (SQL) |
| INC-10 | P0 | Compositor, variables, vista previa y validación | PRO-06, 07 | 09 | Bajo |
| INC-11 | P0 | Envío manual asistido y métricas honestas, con límite de frecuencia y deduplicación | PRO-08, 09, 10, 14 | 10 | Medio |
| INC-12 | P1 | Vista de semana y filtro multi-barbero | CIT-05 | 03 | Bajo |
| INC-13 | P1 | Recordatorio de cita por wa.me (reutiliza el consentimiento y E.164; es mensaje de servicio, no de marketing) | CIT-18 | 03, 07 | Bajo |
| INC-14 | P1 | "Mis citas" (barbero ↔ usuario) y vincular un walk-in a un perfil | CIT-16, 17 | 04 | Bajo |
| INC-15 | P1 | Modo `AUTO` de sello | CIT-12 | 05 | Bajo |
| INC-16 | P1 | Uso de promoción y métricas de conversión (con la etiqueta de correlación) | PRO-16 | 11 | Bajo |
| INC-17 | P1 | Ocupación por barbero | CIT-RN-31 | 06 | Bajo |
| INC-18 | P2 | Cumpleaños (campo, consentimiento y segmento) | PRO-18 | 07 | Medio (datos personales) |
| INC-19 | P2 | WhatsApp Cloud API (Embedded Signup, plantillas, outbox, webhooks) | PRO-17 | 11, D7 | Alto (externo y costos) |
| INC-20 | P2 | Reserva pública online | n/a | 03 | Alto (antispam) |
| INC-21 | P2 | Clientes identificados por teléfono (sin correo) | n/a | D1 | Alto (identidad y auth) |

### 3.1 Primer incremento recomendado: **INC-01 "Catálogo de barbería"**

**Por qué primero:** es **aditivo** (tablas nuevas más una columna anulable en `BusinessSettings`), no toca sellos, identidad, consentimiento ni servicios externos, y fija el patrón que usarán todas las tablas nuevas: RLS `FORCE`, FKs compuestas, `withTenant`, `assertPermission`, `parseInput` y auditoría. Además es la base de la agenda.

**Alcance exacto:**
1. Migración: `barbers`, `services` (con `business_id`, FK compuesta, RLS `FORCE`, CHECK de duración y precio) y `business_settings.appointments_enabled boolean NULL`.
2. `isAppointmentsEnabled(business)` en el dominio, con prueba unitaria (BARBERSHOP sin anulación → sí; CAFE con `true` → sí; BARBERSHOP con `false` → no).
3. Permisos `appointment:read`, `appointment:manage`, `barber:manage` y `service:manage` en `rbac.ts`, más la prueba de la matriz.
4. `src/server/modules/barbershop/{schemas,domain,service}.ts` con CRUD de barberos (nombre, activo) y de servicios (nombre, descripción, duración, precio, activo). Si tienen historial se desactivan, no se borran.
5. UI: Configuración → Barbería (dos listas y formularios). Textos en `es.ts`.
6. Pruebas de integración: RLS (otro negocio → NOT_FOUND), un EMPLOYEE no puede crear, un negocio CAFE → NOT_FOUND, validaciones.
7. Actualizar `PROGRESS.md`.

Fuera de alcance: horarios, agenda, citas y sellos.

**En paralelo y sin dependencia, se sugiere empezar INC-07 (consentimiento) pronto:** cada registro nuevo que entra hoy sin un consentimiento específico es un cliente que después no se podrá contactar por WhatsApp.

---

## 4. Riesgos y notas técnicas para el desarrollador

- `btree_gist` en Postgres embebido y en producción: hay que verificarlo en INC-03. La alternativa es `FOR UPDATE` sobre el barbero.
- Los segmentos usan SQL crudo sobre `stamp_transactions` y `visits` y necesitan índices `(business_id, created_at)` (ya existe) y `visits(business_id, profile_id, occurred_at)`.
- La anonimización (`cards/service.ts`) debe extenderse a citas, visitas, consentimientos y destinatarios. Agregar una prueba que falle si se agrega una tabla nueva con PII sin incluirla en la anonimización.
- El `phone` actual es texto libre: hace falta un backfill de `phoneE164` con el país del negocio, y los que no se puedan normalizar quedan en `null`.
- La clave idempotente `appt_{uuid sin guiones}` comparte el espacio único `(business_id, idempotency_key)` con las claves aleatorias actuales. El prefijo evita colisiones.
- El logger ya redacta `phone`. Agregar `phoneE164`, `contactPhone` y `renderedMessage`.

---

## 5. Decisiones que requieren aprobación del usuario

| # | Decisión | Alternativas | Recomendación |
|---|---|---|---|
| **D1** | **Clientes walk-in sin correo** (`Customer.email` es obligatorio) | (A) Exigir el correo siempre: fricción alta en la barbería. (B) La cita guarda `contactName` y `contactPhone` sin perfil; sin tarjeta no hay sello hasta que el cliente se registre con el QR (menos de 1 min en la silla). Después se vincula (P1). (C) Hacer el correo opcional y crear perfiles solo con teléfono: cambia la identidad global, los enlaces mágicos y la recuperación de acceso. | **B en el MVP.** No toca auth. C se evalúa en P2 con datos de cuántos walk-ins no se registran. |
| **D2** | Barbero: ¿usuario o recurso? | (A) Membresía obligatoria: cada barbero necesita correo y contraseña. (B) Recurso con vínculo opcional a un usuario. | **B.** La mayoría de los barberos no inicia sesión. Si alguno lo hace, se vincula a su membresía EMPLOYEE. |
| **D3** | Sello al completar la cita | OFF · OFFER (un toque) · AUTO · configurable | **Configurable, con OFFER por defecto.** AUTO llega en P1. Siempre con la clave idempotente por cita y las reglas actuales (cooldown y límite diario). |
| **D4** | Clientes con el `marketingOptIn` genérico ("novedades") | (A) Tratarlos como consentimiento para WhatsApp. (B) Marcarlos como "legado" y excluirlos hasta que reconfirmen en su portal o en un nuevo registro. (C) Permitirlos solo en el modo manual con una declaración del dueño. | **B** (conservador). El texto no mencionaba WhatsApp ni guardaba la fecha ni el origen. Bajo la Ley 8968 el responsable debe poder **probar** un consentimiento específico. |
| **D5** | Consentimiento registrado por el personal (verbal en el mostrador) | Permitirlo · no permitirlo · permitirlo con confirmación del cliente | **No en el MVP.** En P1 se permite con origen `STAFF_RECORDED`, actor y aviso, y idealmente con confirmación posterior del cliente. |
| **D6** | Límite de frecuencia por defecto | 1/semana · 2/30 días · 4/30 días | **2 cada 30 días con un mínimo de 7 días entre mensajes.** El dueño solo puede bajarlo. |
| **D7** | **Cloud API: costos y modelo** | (A) Cada negocio conecta su WABA (Embedded Signup) y paga a Meta directamente. (B) SelloClub paga y lo traslada al cliente (reventa con margen). (C) Un número compartido de la plataforma. | **A.** Requiere el registro de SelloClub como Tech Provider ante Meta. Meta cobra los mensajes de marketing por mensaje y según el país: hay que confirmar la tarifa vigente para CR antes de definir el plan. C se descarta porque mezcla las marcas y el opt-in de distintos negocios. |
| **D8** | Activar el módulo de citas en otras categorías | Solo SUPER_ADMIN · el OWNER desde Configuración | **SUPER_ADMIN en el MVP** (control del alcance comercial). Después puede ser una opción del plan. |
| **D9** | Cumpleaños | No pedirlo · día y mes opcional · fecha completa | **Día y mes opcional (P2)**, con la finalidad explicada. El año no hace falta (minimización de datos). |
| **D10** | Ventana para "No asistió" y política de ausencias | 10, 15 o 30 min · penalizar o no | **15 min fijo, sin penalización en el MVP.** Solo se mide. |
| **D11** | **Revisión legal** (Ley 8968 y PRODHAB) | n/a | Antes de lanzar el módulo 2: actualizar `/legal/privacidad` (finalidad marketing por WhatsApp, encargado vs. responsable, derechos de acceso, rectificación, cancelación y oposición) y confirmar si los negocios deben inscribir su base ante la PRODHAB. SelloClub actúa como **encargado** y el negocio como **responsable**. Esto no es asesoría legal. |
| **D12** | ¿Citas y promociones son módulos pagos? | Incluidos · complemento del plan | Hay que decidirlo junto con "Planes y facturación" (pendiente en `PROGRESS.md`). La activación por bandera (D8) ya deja preparado el cobro. |
| **D13** | Límite de destinatarios por campaña manual | 50 · 100 · sin límite | **100** (protege el número del negocio de reportes y bloqueos). |

---

## Revisión PO: INC-01 "Catálogo de barbería"

Fecha: 2026-12-14 · Revisado con `git diff main` (sin commit), contra §1.2 (CIT-01, CIT-04), §1.3, §3.1 y las decisiones aprobadas en `README.md`. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES.** No hay bloqueos. Las observaciones se resuelven en este incremento si son baratas, o se arrastran a INC-02/03.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-01: alta, edición y desactivación de barberos | ✔ Cumple | `createProfessional`, `updateProfessional` y `setProfessionalActive`, con confirmación y auditoría (`professional.*`). |
| CIT-04: servicios con nombre, descripción, duración, precio y activo | ✔ Cumple | CHECK en BD (nombre de 1 a 80 caracteres, duración de 5 a 480 en múltiplos de 5, precio ≥ 0) y nombre único por negocio sin distinguir mayúsculas. El precio se guarda en centavos de `business.currency` y se muestra con `formatMoney`. |
| Activación por categoría y anulación solo del SUPER_ADMIN (D8, README) | ✔ Cumple | `isAppointmentsEnabled` (null sigue la categoría), selector en `/admin/negocios/[id]` con auditoría, y prueba de que el dueño no puede cambiarlo. |
| CIT-RN-01: el módulo apagado responde NOT_FOUND en el servicio, no solo en el menú | ✔ Cumple | `assertModuleEnabled` en cada caso de uso. La página llama a `notFound()`. Hay prueba. |
| CIT-RN-02: negocio suspendido no puede modificar | ✔ Cumple | RBAC (`schedule:manage` es `false` con SUSPENDED). Hay prueba unitaria. |
| CIT-RN-03: barbero inactivo, con aviso "N citas futuras" | ◐ Diferido (legítimo) | Todavía no existen citas. **Obligatorio en INC-03** al desactivar un barbero o un servicio. |
| CIT-RN-04: no se borran si tienen historial; se pueden borrar si no tienen | ◐ Diferido (legítimo) | Solo hay desactivación, que no pierde datos. El borrado sin historial queda para cuando exista historial que verificar. |
| CIT-RN-05: duración y precio | ✔ Cumple | Sin separadores de miles y con hasta 2 decimales. Evita ambigüedad entre "12.500" y "12,5". |
| Permisos (§0.1) | ✔ Cumple, con otro nombre | `appointment:read` (todos los roles y SA) y `schedule:manage` (OWNER, MANAGER y SA) sustituyen a `barber:manage` y `service:manage`. Es aceptable. **Pendiente en INC-03:** `appointment:manage` debe incluir al EMPLOYEE (el recepcionista agenda), separado de `schedule:manage`. |
| Aislamiento (RLS `FORCE`, IDOR, `businessId` ajeno) | ✔ Cumple | Política `tenant_isolation` en las dos tablas, y pruebas con y sin contexto, de escritura cruzada y de NOT_FOUND con un `businessId` ajeno. |
| D2: barbero como recurso, sin login | ✔ Cumple | Modelo `Professional` sin `userId`. El vínculo opcional queda para P1 (INC-14). Es legítimo. |
| Navegación | ✔ Cumple (con desviación aceptada) | Página propia `/panel/[slug]/barberia` en el menú lateral, en vez de "Configuración → Barbería". Es mejor, porque el EMPLOYEE también puede verla. Agenda en la barra inferior: diferido a INC-03 (legítimo, porque la agenda todavía no existe). |
| Pruebas | ✔ Cumple | Unitarias (activación, precio, duración y matriz RBAC) e integración (CRUD, nombre duplicado, CHECK de BD, permisos, activación, RLS). |
| `PROGRESS.md` actualizado | ✔ | Modificado en el diff. |

**Observaciones no bloqueantes** (copy y UX):
1. **El precio no indica la moneda.** Cambiar la etiqueta a "Precio (₡)" o "Precio ({moneda})" según `business.currency`. Hoy el dueño no sabe en qué moneda escribe hasta que guarda.
2. **El título de desactivar no dice el nombre.** "¿Desactivar este barbero?" no nombra a quién, mientras que "Activar: {nombre}" sí. Unificar a "¿Desactivar a {nombre}?" y "¿Desactivar {servicio}?", porque en el celular la lista es larga y se confunde.
3. **Se permiten barberos con el mismo nombre.** En la agenda (chips) dos "Carlos" serán indistinguibles. Recomiendo un nombre único por negocio entre los barberos activos, o al menos un aviso. Se puede resolver antes de INC-03.
4. **El campo "Orden" (número) es técnico para el celular.** Se acepta en el MVP. A futuro conviene reemplazarlo por flechas de subir y bajar.
5. **La etiqueta "Barbería" se usa también cuando el SA activa el módulo en otra categoría** (por ejemplo, un salón de belleza). A futuro conviene mostrar "Citas" en el menú cuando la categoría no es BARBERSHOP.
6. **Tono del copy.** El panel usa "tú" ("Agrega", "Indica"), igual que el resto del panel, y es consistente. El voseo se reserva para los textos que ve el cliente final (módulo 2). Los ejemplos con voseo de este documento para el panel deben leerse en "tú".
7. Desactivar un elemento ya inactivo registra una auditoría repetida. Es menor y se puede ignorar.

**Correcciones requeridas:** ninguna bloqueante. Las observaciones 1 y 2 conviene resolverlas en este mismo PR (son solo copy). La 3 debe quedar resuelta antes de INC-03.

---

## Revisión PO: INC-02 "Horarios, días libres y disponibilidad"

Fecha: 2026-12-14 · Rama `feature/barberia-horarios` (sin commit) · Revisado con `git diff` y los archivos nuevos, contra CIT-02, CIT-03, CIT-08 y CIT-RN-06 a CIT-RN-08. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES.** No hay bloqueos para cerrar INC-02. Dos observaciones **deben resolverse antes o dentro de INC-03**, porque afectan horarios que se ofrecerán al agendar.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-02: horario semanal por barbero, con pausas | ✔ Cumple | Hasta 4 turnos por día, en múltiplos de 5 min. El horario se reemplaza completo en una transacción con el barbero bloqueado (`FOR UPDATE`), con auditoría. El editor muestra el lunes primero, "Libre" en los días sin turnos y los errores por día ("Lunes: Los turnos se solapan."). |
| CIT-RN-06: turnos válidos y sin solapes, en la zona del negocio | ✔ Cumple | `validateWeeklySchedule` (pura y probada), CHECK en BD (día, rango, orden, múltiplos de 5) y prueba de dos reemplazos concurrentes. Sin EXCLUDE en BD es aceptable: el horario se reemplaza completo bajo bloqueo. |
| CIT-03: días libres o vacaciones | ✔ Cumple | Días completos inclusivos, o por horas (de la hora de inicio del primer día a la de fin del último), con motivo opcional (máx. 200), hasta 1 año, y se pueden quitar con confirmación. Se calculan en la zona del negocio, con auditoría y CHECK `ends_at > starts_at`. |
| CIT-08 y CIT-RN-07: solo horarios libres | ✔ Cumple (sin citas todavía) | `availableSlots`: el servicio debe caber entero en **un** turno, sin días libres y sin horas pasadas. `busy` queda listo para INC-03. |
| CIT-RN-08: rejilla de 15 min y solo horas futuras | ◐ Parcial | El paso es fijo de 15 min, pero se cuenta **desde el inicio de cada turno**, no desde las horas en punto. Con un turno a las 09:05 se ofrecen 09:05, 09:20… Ver la observación B. |
| CIT-RN-11: ventana de 60 días | ◐ Diferido a INC-03 (legítimo) | Solo aplica al crear citas. Aquí la consulta de disponibilidad es informativa. |
| Barbero o servicio inactivo | ✔ Desviación aceptada | Devuelve una lista vacía con motivo (`PROFESSIONAL_INACTIVE` o `SERVICE_INACTIVE`) en vez de NOT_FOUND, y la pantalla lo explica. **Condición para INC-03:** *crear o reprogramar* una cita con un barbero o servicio inactivo debe rechazarse (`PRECONDITION`), no depender de que la lista esté vacía. |
| Aislamiento y permisos | ✔ Cumple | FKs compuestas `(professional_id, business_id)`, RLS `FORCE`, NOT_FOUND para otros negocios, NOT_FOUND con el módulo apagado. El EMPLOYEE consulta pero no edita. Todo probado. |
| Zona horaria y cambio de hora | ✔ Cumple | CR (UTC−6, sin cambio de hora) y pruebas con Nueva York en los dos cambios de hora. La regla para horas inexistentes o repetidas es razonable. |
| Pendientes de INC-01 | ◐ | La moneda en el precio y el nombre en el título de desactivar ya están **resueltos**. Los **barberos con nombre duplicado** siguen sin resolver (comprometido antes de INC-03). |

**Correcciones**

*Bloqueantes para INC-02:* ninguna.

*Resolver antes o dentro de INC-03 (obligatorio):*
- **A. Turnos contiguos.** Se aceptan 09:00–12:00 y 12:00–18:00, pero un servicio de 30 min no puede empezar a las 11:45 porque debe caber en **un** turno. Para el dueño es un único bloque de trabajo y no va a entender el hueco. Hay que **fusionar los turnos contiguos** al guardar (o al calcular) y agregar una prueba.
- **B. Rejilla alineada a las horas en punto.** Los inicios deben caer en :00, :15, :30 y :45 de la hora local (CIT-RN-08), aunque el turno empiece a las 09:05. Si no, en la agenda aparecerán horas raras. Alternativa más simple: exigir turnos en múltiplos de 15 en lugar de 5.
- **C. Barberos con nombre duplicado** (arrastrado de INC-01).
- **D. Avisos de impacto** (CIT-RN-03 y §1.6): al cambiar el horario, agregar un día libre o desactivar un barbero o servicio, listar las citas futuras afectadas.
- **E.** Validar la ventana de 60 días y rechazar barberos o servicios inactivos al crear citas (ver la tabla).

*No bloqueantes (pueden esperar):*
1. **Falta "Copiar a los demás días hábiles"**, prevista en F-CIT-4. Configurar 6 días a mano en el celular es lento. Es la mejora de UX más valiosa de este incremento; recomiendo hacerla pronto (P1 o junto con INC-03).
2. **"Agregar turno" propone de {fin del último} a 23:00.** No es una propuesta realista: mejor una hora después del fin del último turno, o copiar la duración del turno anterior.
3. **Las filas no se reordenan hasta recargar.** Se acepta.
4. **No se puede poner 24:00 como fin en la UI.** Se acepta: el máximo práctico es 23:55 y las barberías no cierran a medianoche.
5. **No hay "negocio cerrado"** (feriados, por ejemplo el 25 de diciembre): hoy hay que agregar el día libre barbero por barbero. Recomiendo un cierre del negocio en P1, antes de la primera temporada de feriados con agenda en uso.
6. **La zona horaria se muestra en crudo** ("(America/Costa_Rica)"). Mostrarla solo si difiere de la del país, o con un nombre legible.
7. **El mensaje `TIME_OFF` es inexacto con un bloqueo parcial.** Dice "El barbero tiene el día libre" aunque solo esté bloqueado por horas. Mejor: "El barbero no está disponible el resto del día".
8. **Una fecha imposible en la URL** (por ejemplo 2026-02-30) no muestra nada. Mejor mostrar "Fecha inválida".

---

## Revisión PO: INC-03 "Agenda del día"

Fecha: 2026-12-14 · Rama `feature/barberia-agenda` (sin commit) · Revisado con `git diff` y los archivos nuevos, contra CIT-05, 06, 07, 09, CIT-RN-07 a CIT-RN-14 y los pendientes A-E de INC-02. No ejecuté las pruebas y el desarrollador tampoco probó en un navegador. Me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, condicionado a 1 corrección bloqueante antes del merge** (la navegación móvil, ver B-1). El núcleo es sólido: no hay doble reserva (EXCLUDE en la BD más validación en el servicio, con prueba de 5 reservas simultáneas), la cita guarda una copia del servicio, el flujo de invitado funciona y el aislamiento entre negocios está completo.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-05: agenda del día, por barbero o de todos | ✔ Cumple | Una tarjeta por barbero con sus turnos, días libres y citas. Navegación al día anterior y siguiente, "Hoy", y filtro por barbero. Los barberos inactivos se muestran solo si tienen citas ese día. |
| CIT-06: cita rápida en el celular | ◐ Cumple con fricción | Al entrar, "Cualquiera" (barbero) y hoy (fecha) ya están elegidos. Cuento unos **6 toques más la búsqueda**: Nueva cita, servicio (un select: 2 toques), hora, cliente, Agendar. El objetivo de CA-CIT-12 era 4 toques más la búsqueda. Es aceptable para el MVP; ver N-1. |
| CIT-07: cliente existente o invitado | ✔ Cumple | El buscador encuentra por nombre, teléfono o correo (mínimo 2 letras, máximo 8 resultados, solo del negocio y sin anonimizados). Para un invitado basta el nombre, y el teléfono es opcional (D1). CHECK de identidad única en la BD. |
| CIT-08 y CIT-RN-07: solo horarios libres | ✔ Cumple | `findSlots` y el guardado usan la misma regla. Si alguien toma el horario antes, se responde CONFLICT ("Ese horario se acaba de ocupar. Elige otro.") y las horas se recargan solas. |
| CIT-09: reprogramar y cancelar con motivo | ✔ Cumple | Reprogramar revalida todo y vuelve a PENDING (CIT-RN-14). Cancelar pide motivo opcional, libera el horario y deja la cita en estado terminal. |
| CIT-RN-09: nunca hay solapamiento | ✔ Cumple | `EXCLUDE USING gist` (btree_gist es trusted y está documentado en DEPLOYMENT). Las citas contiguas no chocan. |
| CIT-RN-10: agendar fuera de horario con confirmación | ✘ No implementado | Hoy se rechaza siempre. Se acepta para el MVP: es la opción más segura. Queda en P1 (N-4). |
| CIT-RN-11: ventana de 60 días | ✔ Cumple | Se valida en el servicio, con `min`/`max` en el campo de fecha y el aviso "Se puede agendar hasta 60 días adelante". Que la vista previa de la página del barbero no la aplique es aceptable: es informativa. |
| CIT-RN-12: transiciones con historial | ◐ Parcial | `canTransition` es pura y está probada. El historial existe solo como **auditoría** (from/to en metadata) y no hay tabla `AppointmentEvent`. CA-CIT-11 ("el historial muestra el horario anterior y el nuevo") **no es visible en la cita**. Ver N-3. |
| CIT-RN-13: concurrencia | ✔ Alternativa aceptada | `FOR UPDATE` sobre la cita en lugar de `version`. Un confirmar o cancelar repetido es idempotente. Riesgo residual: N-5. |
| Pendiente A (turnos contiguos) y B (rejilla alineada) | ✔ Resuelto | `mergeIntervals` y los inicios en :00, :15, :30 y :45, con prueba unitaria. |
| Pendiente C (nombres de barbero únicos) | ✔ Resuelto | Índice único parcial entre los activos. Reactivar con un nombre que choca responde CONFLICT. |
| Pendiente D (avisos de citas afectadas) | ✔ Resuelto | Al desactivar, agregar días libres o cambiar el horario se avisa cuántas citas futuras quedan afectadas y no se cancelan (decisión correcta). |
| Pendiente E (inactivos y ventana al agendar) | ✔ Resuelto | Un barbero o servicio inactivo responde VALIDATION, uno de otro negocio NOT_FOUND, y el pasado o más de 60 días VALIDATION. |
| Permisos | ✔ Cumple | `appointment:manage` incluye al EMPLOYEE (la recepción). El EMPLOYEE agenda, confirma y cancela, pero no edita el catálogo. Probado. |
| Barra inferior para barberías | ✘ **Ver B-1** | Inicio · Agenda · Escanear · Clientes · Programas. |

**Bloqueante**

- **B-1. En el celular desaparecen "QR de registro" y "Barbería".** El shell móvil no tiene menú lateral ni "Más": la barra inferior es el único acceso (`app-shell.tsx`). Con el cambio, una barbería que opera solo desde el celular, que es el caso típico, pierde dos cosas:
  - **el QR de registro**, que es justamente el flujo aprobado en D1 para convertir a un invitado en cliente con tarjeta ("mostrale el QR en la silla");
  - **Barbería** (barberos, servicios, horarios): el dueño no puede configurar su agenda desde el celular, y el estado vacío de la agenda lo manda a "Barbería" sin enlace.

  Reportes ya se perdía antes, igual que Tarjetas, Equipo y Configuración: es una limitación previa, no de este incremento.

  **Corrección mínima aceptable** (cualquiera de las dos):
  - (a) un 5.º ítem **"Más"** que abra la lista completa del menú (es lo recomendado, porque resuelve también la limitación previa);
  - (b) cambiar Programas por **QR** en la barra de barberías **y** agregar en la Agenda un enlace visible "Barberos y horarios" (y en el estado vacío).

**No bloqueantes**

- **N-1. Cita rápida.** Para acercarse a 4 toques:
  - servicio y barbero como **chips**, con el último usado primero, en lugar de `<select>`;
  - casilla **"Ya confirmó"** al crear (F-CIT-1), activada por defecto, para no tener que volver a la agenda a confirmar;
  - subir el bloque de cliente **antes** de las horas, o fijar el botón "Agendar cita" al pie de la pantalla, para no tener que hacer scroll en 360 px.

  Recomiendo resolverlo junto con INC-04.
- **N-2. "Cualquiera" siempre asigna al primer barbero del catálogo.** Eso carga al mismo barbero. P1: repartir entre los barberos (por ejemplo, al que tenga menos citas ese día).
- **N-3. Historial visible en la cita.** Mostrar "Reprogramada de {fecha y hora} a {fecha y hora} por {usuario}" leyendo la auditoría de la entidad. Va en INC-04, junto con los cambios de estado.
- **N-4. Fuera de horario con confirmación** (CIT-RN-10). P1. Hoy un "último cliente a las 18:05" no se puede agendar.
- **N-5. Pantalla desactualizada.** Si alguien reprograma mientras otra persona tiene la agenda abierta, "Confirmar" confirma la cita ya movida. El diálogo muestra la hora vieja. Mitigación barata: pasar `startsAt` esperado a la acción y responder "La cita cambió, recargá" si no coincide.
- **N-6. Restricción EXCLUDE para INC-04.** Hoy solo cubre PENDING y CONFIRMED. Al agregar COMPLETED, como se puede completar **hasta 30 min antes** del inicio, hay que incluir COMPLETED en la EXCLUDE o recortar `ends_at` al completar. Si no, se podría reservar encima de una cita ya atendida. Decidir en INC-04.
- **N-7. Copy y etiquetas.**
  - Estado COMPLETED = "Atendida". Me parece mejor que "Completada": adoptarlo también en los KPIs y en la documentación.
  - El detalle de la cita muestra el teléfono solo del invitado. Mostrar también el del cliente registrado.
  - El aviso de solo lectura de la agenda aparece al final de la página. Ponerlo arriba.
  - El filtro "Ver" exige un envío. Se acepta.
- **N-8. El teléfono del invitado no es consentimiento.** `guest_phone` es un dato operativo de la cita y **nunca** debe entrar en segmentos ni campañas (módulo 2). Dejarlo explícito en INC-09 con una prueba.
- **N-9. Las notas** pueden contener datos personales. La anonimización del cliente debe limpiar `notes` de sus citas (§4). Pendiente desde el diseño.
- **N-10. Menú lateral.** Sigue diciendo "Barbería". Se acepta para barberías. "Citas" queda para cuando el módulo se active en otras categorías.

---

## Revisión PO: INC-04 "Estados, asistencias y visitas"

Fecha: 2026-12-14 · Rama `feature/barberia-asistencias` (cambios en stage, sin commit) · Revisado con `git diff --cached` contra CIT-10, 11, 13, 14, CIT-RN-12, 15 a 18 y los pendientes de INC-03. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES. No hay bloqueos.** El bloqueante B-1 de INC-03 (navegación móvil) quedó resuelto con el ítem "Más" en la barra inferior.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-10: confirmar | ✔ Cumple | Al crear, "Ya confirmó" (activada por defecto) hace que la cita nazca CONFIRMED. Desde la agenda se confirma con un toque más la confirmación. |
| CIT-11: completar | ✔ Cumple | Desde 30 min antes del inicio. Si se intenta antes, el error dice la hora exacta ("se puede completar desde las 9:30"). La agenda deshabilita el botón y explica el motivo. |
| CIT-13: No asistió | ✔ Cumple | Desde el inicio + 15 min. Si llega tarde, pasa de NO_SHOW a COMPLETED **solo el mismo día** (CA-CIT-04 y CA-CIT-05, probados). |
| CIT-14: visita sin cita (walk-in) | ✔ Cumple, con decisión (3) | `/agenda/sin-cita`: barbero y servicio en chips (preseleccionados si hay uno solo) y cliente opcional ("Cliente sin cita"). Crea una cita COMPLETED con `is_walk_in`. |
| CIT-RN-12: historial | ✔ Cumple | `appointment_events` de solo inserción (protegida con trigger), con actor, hora anterior y nueva, motivo y RLS. **Se ve en la cita** (resuelve N-3 de INC-03). |
| CIT-RN-15: anular la asistencia | ✔ Cumple | Ver el fallo (1). La cita sigue "Atendida", con la marca "Asistencia anulada" y el motivo. El texto remite al ajuste manual de sellos. |
| CIT-RN-16: una visita por cita | ✔ Cumple | La visita se deriva de la cita. Es una vista, no una tabla (decisión aprobada en el README). |
| CIT-RN-18: invitados fuera de las visitas del cliente | ✔ Cumple | La vista exige `profile_id`. |
| INC-03 N-1: cita rápida en ≤ 4 toques | ✔ Cumple | Servicio y barbero en chips, "Cualquiera" y hoy por defecto, "Ya confirmó" activada y botón fijo al pie. Desde el formulario: servicio, hora, cliente y "Agendar cita" (más la búsqueda). |
| INC-03 N-3: historial visible | ✔ Cumple | Ver arriba. |
| INC-03 N-5: pantalla desactualizada | ✔ Cumple | Las acciones envían el estado y la hora que vio el usuario. Si no coinciden, se responde CONFLICT "La cita cambió, recarga la agenda." Probado. |
| INC-03 N-6: un horario atendido no se vuelve a reservar | ✔ Cumple | `SLOT_BLOCKING_STATUSES` incluye COMPLETED y NO_SHOW. Lo garantiza el servicio, con el barbero bloqueado. La EXCLUDE sigue cubriendo solo PENDING y CONFIRMED. Es aceptable: todas las escrituras pasan por `lockProfessional`. |
| Gancho de INC-05 | ✔ | `afterAttendanceRecorded` se llama en la misma transacción. La vista ya excluye los sellos con clave `appt_…`. |

**Fallos sobre las decisiones del desarrollador**

1. **Anular la asistencia: solo OWNER/MANAGER, dentro de 24 h, la cita sigue COMPLETED y deja de contar como visita.** ✔ **Aprobado.** Es exactamente CIT-RN-15. Una condición: **el motivo debe ser obligatorio**. Anular quita una visita (y, desde INC-05, deja un sello que hay que revisar), así que la auditoría necesita el porqué. Hoy el motivo es opcional. Es un cambio menor que puede ir en INC-05. Además, los KPIs de INC-06 deben excluir las asistencias anuladas de "Atendidas" y "Visitas".
2. **NO_SHOW sigue bloqueando su horario, igual que COMPLETED.** ✔ **Aprobado para el MVP.** Es simple y coherente con la llegada tardía el mismo día, y la llegada sin cita cubre el uso inmediato del barbero libre. Queda en P1 liberar **el resto** del horario de un NO_SHOW para reservas nuevas, si los dueños lo piden.
3. **Llegada sin cita siempre "ahora", sin registro retroactivo, y puede solaparse.** ✔ **Aprobado.** Que se solape es correcto: la asistencia es un hecho, no una reserva. Reemplaza mi CIT-RN-17 ("hasta 7 días atrás") para el MVP. En P1 va el **registro tardío** solo para OWNER y MANAGER (del mismo día o de hasta 7 días), con el evento correspondiente. Ver N-1.
4. **"Ya confirmó" activado por defecto.** ✔ **Aprobado.** Era mi recomendación en F-CIT-1: quien agenda suele estar hablando con el cliente.
5. **Vista de visitas = citas atendidas no anuladas con perfil ∪ sellos sin clave `appt_`, sin invitados.** ✔ **Aprobado como fuente de eventos**, con la regla de deduplicación de abajo.

**Deduplicación de visitas (para implementar en INC-05)**

**Una visita es un día de negocio con actividad del cliente**: `COUNT(DISTINCT fecha local)` por `(business_id, profile_id)`, con la fecha en `businesses.timezone`. Motivos:
- El cliente estuvo físicamente una vez. La cita y el sello por QR del mismo día son la misma visita, y dos sellos el mismo día (si `maxStampsPerDay > 1`) también.
- Coincide con la definición de "actividad" de los segmentos (§2.3) y con la métrica actual de "clientes recurrentes" del dashboard (días distintos con sello). Así no conviven dos definiciones de visita.

Implementación sugerida:
- Mantener `customer_visits` como **eventos** y agregar `customer_visit_days (business_id, profile_id, visit_date, has_appointment)`, con `visit_date = (visited_at AT TIME ZONE b.timezone)::date` (JOIN a `businesses`).
- Los conteos de la ficha del cliente, de los KPIs (INC-06) y de los segmentos (INC-09) leen **días**, no eventos.
- El desglose de la ficha pasa a "{n} días con cita · {m} días solo con sello". Un día con los dos cuenta como "con cita".
- Para las citas, usar `starts_at` como `visited_at` (no `completed_at`), para que una cita completada 30 min antes, o una llegada tardía, caiga en el día correcto.

Hasta INC-05 es **aceptable** como está: la rama no se ha liberado y el error solo aparece si coinciden cita y sello el mismo día. Es **condición de aprobación de INC-05**, con una prueba que falle sin la deduplicación (una cita atendida más un sello por QR el mismo día debe dar 1 visita).

**No bloqueantes**
- **N-1. Una cita olvidada no se puede cerrar al día siguiente.** "Solo se puede completar el mismo día de la cita" vale también para PENDING y CONFIRMED, no solo para NO_SHOW. Si el barbero olvidó marcarla ayer, hoy solo puede cancelarla o marcarla como no asistida, y eso deja datos falsos. P1, junto con el registro tardío del fallo (3): permitir al OWNER o MANAGER completar hasta 7 días después, guardando el evento como "registro tardío".
- **N-2. Copy de la ficha del cliente.** "{a} con cita · {s} con sello" será ambiguo cuando las citas también den sello (INC-05). Cambiarlo junto con la deduplicación (ver arriba).
- **N-3. "Última visita"** usa `formatDateTime` sin pasar la zona del negocio. Pasar `business.timezone`, como en el resto de la agenda.
- **N-4. Anulación y sellos.** Cuando exista el sello por cita (INC-05), la pantalla de anular debe mostrar si la cita tiene un sello `appt_…` y enlazar directamente al ajuste manual, que ya existe. No se revierte solo (CIT-RN-15).

---

## Revisión PO: INC-05 "Sello al completar la cita"

Fecha: 2026-12-14 · Rama `feature/barberia-sello-citas` (sin commit) · Revisado con `git diff` y los archivos nuevos, contra CIT-12, CIT-RN-19 a CIT-RN-24 y las condiciones que puse al aprobar INC-04. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, condicionado a 1 corrección bloqueante** (B-1: el sello de una cita solo puede darse el día de esa cita). El diseño es el correcto: un solo sistema de sellos, a través de `addStampTx` (el mismo núcleo que la caja, con tarjeta bloqueada, reglas del programa, libro mayor y outbox de wallets en la misma transacción), con la clave fija `appt_<id>`. Hay un sello por cita, siempre.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-12: sello con un toque al completar | ✔ Cumple | "Dar sello" en la agenda y en el detalle de la cita. Dos toques o dos dispositivos dan 1 solo sello (el segundo queda como `replayed`). Probado con concurrencia. |
| CIT-RN-19: modo OFF/OFFER/AUTO, con OFFER por defecto | ✔ Cumple | Lo configuran el OWNER o MANAGER en Barbería (`business:update`), con auditoría. **Nota 3 aprobada:** si quien completa no puede sellar, AUTO pasa a OFFER. |
| CIT-RN-20: clave determinística e idempotente | ✔ Cumple | `appt_` + UUID sin guiones. Si el sello ya existe, nunca se suma otro, aunque la tarjeta haya cambiado después (NEW_CARD). |
| CIT-RN-21: elegir la tarjeta | ✔ Cumple, mejor que lo especificado | Se usa el programa configurado o, si no hay, el único programa activo. **Nota 2 aprobada:** con varios programas activos y ninguno elegido se responde PROGRAM_AMBIGUOUS, con un mensaje que manda a configurarlo. No adivinar es correcto. |
| Emisión automática de tarjeta (`autoIssueCard`) | ✔ Aceptado (opt-in, apagado por defecto) | Se desvía de CIT-RN-21 ("no se crea tarjeta automáticamente"), pero es aceptable: el cliente ya tiene perfil y aceptó los términos, respeta `maxCards` y la disponibilidad del programa, y queda auditado. |
| CIT-RN-22: una negación no deshace la asistencia | ✔ Cumple | **Nota 4 aprobada:** la cita queda COMPLETED con DENIED y el motivo, y se puede reintentar. Ver B-1 para el límite del reintento. |
| CIT-RN-23: aviso en Escanear | ✔ Cumple | "Este cliente ya recibió hoy el sello de su cita. Revisa antes de sumar otro." **Nota 7 aprobada:** avisa pero no bloquea. La barrera dura sigue siendo `maxStampsPerDay = 1`. Falta una prueba de `hasAppointmentStampToday` (N-4). |
| CIT-RN-24: completar no canjea | ✔ Cumple | |
| Invitados | ✔ Cumple | **Nota 6 aprobada:** quedan como NOT_APPLICABLE y nunca se sellan. Sellar la visita cuando el invitado se registre queda para P1, junto con la vinculación del invitado a un perfil (INC-14). |
| Condición INC-04: visitas por día de negocio | ✔ Cumple | `customer_visit_days` agrupa por la fecha local (zona de `businesses`). Una cita cuenta por `starts_at`. La ficha dice "{n} días con cita · {m} días solo con sello". Probado: cita más QR el mismo día = 1 visita. |
| Condición INC-04: motivo obligatorio al anular | ✔ Cumple | Mínimo 3 y máximo 200 caracteres. Probado. |
| Condición INC-04: la anulación muestra el sello `appt_` y enlaza al ajuste manual | ✔ Cumple | El aviso dice "Esta cita sumó un sello…" o "Esta cita no sumó sello.", con el enlace "Ir al ajuste manual de sellos" si el usuario tiene `stamp:adjust`. |
| Nota 5: el resultado del sello no aparece en el historial visible | ◐ Aceptado con mejora (N-2) | Está en la auditoría y como estado ("Sello dado" o "Sin sello") en la cita. |

**Bloqueante**

- **B-1. Un sello de cita puede darse días después de la visita y saltarse el límite diario.** El botón "Dar sello" (OFFER) y el reintento tras una negación no tienen límite de tiempo. Caso concreto:
  1. Con `maxStampsPerDay = 1`, el cliente recibe un sello por QR y luego se completa su cita. El sello de la cita se niega con DAILY_LIMIT, que es lo correcto.
  2. **Al día siguiente**, "Reintentar" da el sello, porque el límite diario se evalúa sobre el día del reintento, no sobre el de la visita.

  Resultado: 2 sellos por una visita, justo lo que este módulo debe impedir. Lo mismo pasa con un "Dar sello" sobre una cita de la semana pasada que nunca se selló.

  **Corrección:** permitir "Dar sello" y "Reintentar" (y AUTO) **solo durante el día local del negocio en que empezó la cita** (`starts_at`). Fuera de ese día se responde PRECONDITION "El sello de una cita solo se da el día de la visita; usa el ajuste manual si corresponde" y se oculta el botón. Debe ir con una prueba de integración: DAILY_LIMIT el día D, reintento el día D+1, rechazado. La regla va en `appointment-stamps.ts` (pura) y se aplica en `stampAppointment` y `canOfferStamp`.

**No bloqueantes**
- **N-1. La respuesta al dar el sello no muestra el progreso.** Hoy solo dice "Sello registrado". F-CIT-2 pide el avance ("Sello registrado · 4/10") y, si `rewardUnlocked`, "¡Recompensa disponible!" con un enlace al canje. El servicio ya devuelve `stampCount`, `stampsRequired` y `rewardUnlocked`. Es lo que más valor percibe el barbero; recomiendo hacerlo pronto.
- **N-2. El resultado del sello no está en el historial de la cita.** Agregar eventos `STAMP_GRANTED` y `STAMP_DENIED` (con el motivo) a `appointment_events`, para que el historial cuente la historia completa sin ir a la auditoría.
- **N-3. Copy.**
  - Unificar "Dar sello" (botón) y "Sello registrado" (toast) con el vocabulario de la caja ("Sellar", "Sello agregado"), si la caja usa otro.
  - Cambiar "Sin sello" a "Sello pendiente" cuando el motivo se puede reintentar ese mismo día (ver B-1).
- **N-4. Falta una prueba de `hasAppointmentStampToday`.** Debe cubrir hoy sí, ayer no, otro cliente no, y el módulo apagado.
- **N-5. Programa elegido que luego se archiva o desactiva.** Hoy el sello queda DENIED (PROGRAM_INACTIVE). En la configuración de Barbería conviene mostrar el aviso "El programa elegido ya no está activo".

---

## Revisión PO: INC-06 "Dashboard de citas"

Fecha: 2026-12-14 · Rama `feature/barberia-dashboard` (sin commit) · Revisado con `git diff` y los archivos nuevos, contra CIT-15, CIT-RN-25 a CIT-RN-31 y la exclusión de asistencias anuladas (INC-04). No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, condicionado a 1 corrección bloqueante** (B-1: el EMPLOYEE ve los ingresos). Las métricas salen de datos reales, se calculan en SQL bajo RLS con cortes por día local, y cada tarjeta explica su definición en la UI. Es justo lo que pedía el PRD.

| Criterio | Estado | Fallo y comentario |
|---|---|---|
| CIT-15: KPIs del día o del rango, con filtro de barbero | ✔ Cumple | Página `/agenda/indicadores` (hoy por defecto, hasta 92 días) y la tarjeta "Hoy en la agenda" en el inicio. |
| CIT-RN-25: "Citas" = todas menos CANCELLED | ✔ Cumple | |
| CIT-RN-26 y CIT-RN-27: pendientes, confirmadas, atendidas, canceladas y no asistió | ✔ Cumple | Pendientes y confirmadas aparecen por separado. |
| Atendidas = COMPLETED sin anular | ✔ **Aprobado** | Las anuladas se informan aparte ("N asistencias anuladas, fuera de Atendidas y Visitas"). Cumple la condición de INC-04. |
| CIT-RN-28: tasa de no asistencia, "—" con menos de 5 | ✔ Cumple | Función pura con prueba. |
| CIT-RN-29: Visitas | ✔ **Aprobado** | Días con visita de clientes registrados más cada visita atendida sin cliente registrado. Coherente con la deduplicación por día y con CIT-RN-18. **Con el filtro de barbero solo cuentan sus citas atendidas: aprobado** (los sellos no tienen barbero), con la nota visible en la UI. |
| CIT-RN-30: recurrentes, sin el mínimo de 30 días | ◐ **Aprobado con condición (N-1)** | Que la definición sea "2 o más días dentro del rango" y esté explicada en la UI está bien. Pero con el rango por defecto (hoy) siempre da 0, y eso confunde. |
| CIT-RN-31: ocupación | ◐ **Aprobado con ajustes (N-2)** | Reservados / (turno − días libres). Se acepta que pueda pasar de 100% por las llegadas sin cita, que son reales. **Las anuladas no deben contar como reservadas**: ver N-2. |
| Ingreso estimado (precio de lista) | ✘ **Ver B-1** | La etiqueta es honesta ("No son cobros reales"), pero hoy lo ve cualquiera con `appointment:read`. |
| Top 5 servicios | ✔ Aprobado | Ordenados por atendidas. Muestran el nombre actual del servicio (se agrupan por `service_id`), y es aceptable. |
| Página propia en vez de una pestaña de Reportes | ✔ **Aprobado** | El EMPLOYEE necesita ver la operación de su agenda sin `report:read`. Encaja con la agenda. |

**Bloqueante**

- **B-1. Los ingresos los ve todo el equipo.** "Ingreso estimado" (tarjeta, tabla de servicios y columna de ingreso) aparece para el EMPLOYEE, porque la página solo exige `appointment:read`. En una barbería, ver los ingresos del negocio es información del dueño, y el resto del panel ya reserva los reportes a `report:read` (OWNER y MANAGER). **Corrección:** el servicio devuelve los campos de ingreso solo si `can(actor, "report:read")` (null para el resto), la UI oculta la tarjeta y la columna, y hay una prueba de que el EMPLOYEE no recibe `estimatedRevenueCents` ni `revenueCents`. El resto de los indicadores (operativos) sí los puede ver el EMPLOYEE.

**No bloqueantes**
- **N-1. Recurrentes en rangos cortos.** Mostrar "—" con la pista "Elige un rango de 14 días o más" cuando el rango sea menor de 14 días, en lugar de un 0 engañoso. La etiqueta "Clientes recurrentes (citas)" tampoco es exacta: sin filtro, los días con solo sello también cuentan. Usar "Clientes recurrentes (en el rango)" para no confundirla con la métrica de 90 días del inicio, que se basa en sellos.
- **N-2. Ocupación.**
  - Excluir de los minutos reservados las citas con asistencia anulada, para ser coherentes con "Atendidas".
  - Las PENDING o CONFIRMED **ya pasadas** que nadie cerró inflan la ocupación. Se acepta por ahora; mejora cuando exista el cierre tardío (INC-04 N-1).
  - Mostrar ">100%" con la pista "incluye llegadas sin cita fuera del horario".
- **N-3. Lo que no está implementado.** Los indicadores tienen buena base, pero faltan dos cosas que el dueño va a pedir: una comparación con el periodo anterior y la exportación a CSV. Quedan en P1.

**Alcance P0 del módulo 1:** con INC-01 a INC-06 aprobados, la funcionalidad P0 está completa **una vez que se corrija el B-1 de INC-06**, salvo un requisito de §1.7.9 que sigue pendiente: **la prueba E2E de barbería** (crear cita → completar → dar sello). Hoy `tests/e2e` solo tiene `full-flow.spec.ts`. El módulo 1 P0 se da por **cerrado** cuando esa prueba E2E exista y pase.

---

## Revisión PO: INC-07 "Consentimiento WhatsApp"

Fecha: 2026-12-14 · Rama `feature/consentimiento-whatsapp` (sin commit) · Revisado con `git diff` y los archivos nuevos, contra PRO-11, 12, 13 y 15, CA-PRO-11 y 12, PRO-RN-20 a PRO-RN-27, D4, D5 y D11. Esto no es asesoría legal: la revisión legal (D11) sigue pendiente antes de lanzar el módulo 2. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, condicionado a 2 correcciones bloqueantes** (B-1: anonimización del libro de consentimiento; B-2: texto del consentimiento). El modelo es sólido:
- Un libro de solo inserción (protegido con trigger), con canal, acción, origen, versión del texto, número consentido, actor e IP.
- El estado vigente se calcula con el último registro.
- CHECKs que hacen cumplir D5 en la base: el personal solo registra bajas.
- RLS forzado, y el `marketingOptIn` heredado migra como GENERAL, nunca como WhatsApp (D4).

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| PRO-11: casilla clara y desmarcada en el alta | ✔ Cumple (ver B-2 para el texto) | Separada de los términos y de "novedades". El número se muestra en vivo dentro del texto. |
| CA-PRO-11: casilla marcada sin teléfono → error | ✔ Cumple | Error "Indicá tu número de WhatsApp para recibir promociones" en el campo y no se crea nada. Probado. |
| PRO-RN-20 y 21: expreso, específico y con constancia | ✔ Cumple | Se guardan la versión `wa-2026-12-v2`, el origen (SIGNUP_FORM o CUSTOMER_PORTAL), el número, el actor, la IP y la fecha. |
| PRO-12 y CA-PRO-12: retiro desde "Mis tarjetas" | ✔ Cumple | Un toque, sin motivo, efecto inmediato e idempotente. Se puede volver a aceptar con el número. |
| PRO-13: el personal registra la baja | ✔ Cumple | Cualquier rol, con nota opcional ("respondió BAJA"). |
| PRO-15: historial | ✔ Cumple | OWNER y MANAGER ven qué pasó, cuándo, por qué origen y quién lo registró. |
| PRO-RN-23: exclusión "no contactar" | ◐ Diferido (aceptado) | Una baja anterior solo se revierte marcando de nuevo (probado). La lista de exclusión por número queda para INC-09, y **debe existir antes de INC-11**. |
| PRO-RN-24: cambio de teléfono | ✔ Cumple | Ver el fallo (3). |
| PRO-RN-27: exportación y anonimización | ◐ **Ver B-1** | La exportación incluye el historial y el E.164 (derecho de acceso). La anonimización retira todos los canales, pero **conserva el teléfono en el libro**. |
| Normalización E.164 | ✔ Cumple | Teléfonos de CR (8 dígitos, con o sin 506), "00" como "+", y E.164 de otros países. El backfill aplica la misma regla que el código, con una prueba que lo compara. |

**Fallos sobre las decisiones del desarrollador**
1. **Solo se registra consentimiento con una sesión de confianza.** ✔ **Aprobado.** Es la decisión correcta: nadie consiente en nombre del dueño de un correo, y deja de copiarse el `marketingOptIn` sin sesión. **Pero no debe perderse en silencio (N-1):** si la persona marcó la casilla y no se registró, la pantalla de confirmación debe decir "Para activar las promociones por WhatsApp, entrá a Mis tarjetas con el enlace que te enviamos al correo".
2. **Una casilla sin marcar no retira nada.** ✔ **Aprobado.** El retiro debe ser un acto explícito: volver a registrarse sin marcar la casilla no es oponerse.
3. **Cambio de teléfono → WITHDRAWN (PHONE_CHANGED), y hay que volver a consentir.** ✔ **Aprobado.** Es PRO-RN-24, y el portal explica "Cambiaste tu teléfono: vuelve a aceptar…".
4. **Teléfonos fijos (2xxx/4xxx) válidos, con el aviso "WhatsApp poco probable".** ✔ **Aprobado.** Es solo una pista y no bloquea. Queda pendiente (no bloqueante) verificar los rangos con el plan de numeración de SUTEL antes de INC-09.
5. **El personal nunca da altas; el EMPLOYEE registra bajas pero no lee el historial.** ✔ **Aprobado.** Cumple D5 y la minimización: el EMPLOYEE no necesita el historial para cumplir una baja, que además es idempotente.

**Bloqueantes**
- **B-1. La anonimización deja el teléfono en el libro de consentimiento.** `consent_records` es de solo inserción, así que tras "Eliminar datos del cliente" quedan el `phone_e164` (de cada alta), la `ip` y la `note` (texto libre del personal). Eso contradice la anonimización que promete el producto y el derecho de supresión de la Ley 8968.

  **Corrección:**
  - Permitir en el trigger **una única** forma de UPDATE: redactar (`phone_e164`, `ip` y `note` a NULL) las filas de un perfil anonimizado. Se rechaza cualquier otro cambio.
  - Ejecutar esa redacción dentro de la anonimización.
  - Se conservan como constancia, sin datos personales, el canal, la acción, el origen, la versión y las fechas.
  - Agregar una prueba de que, tras anonimizar, ninguna fila del perfil conserva teléfono, IP ni nota, y de que un UPDATE que no sea de redacción sigue fallando.
- **B-2. El texto no dice cómo darse de baja.** Hoy dice: "Acepto recibir promociones de {negocio} por WhatsApp al {telefono}. Puedo darme de baja cuando quiera." Dice **quién**, **qué**, **por qué canal** y **a qué número**, pero no **cómo** darse de baja. El texto es el artefacto que se guarda con cada consentimiento, y conviene que la v1 que se recolecte ya sea completa.

  **Propuesta (v2):** "Acepto recibir promociones de {negocio} por WhatsApp al {telefono}, como máximo 2 mensajes al mes. Puedo darme de baja cuando quiera respondiendo BAJA o desde Mis tarjetas. Ver [política de privacidad]."
  - Se agregan el **cómo** (alineado con el pie de PRO-RN-11), la **frecuencia** (D6) y el **enlace** a la política, que hoy solo aparece en la casilla de términos.
  - Subir la versión del texto (`wa-2026-12-v2`) antes del merge.
  - La revisión legal (D11) puede ajustar la redacción después, con otra versión.

**No bloqueantes**
- **N-1. Feedback cuando no se registra el consentimiento** (fallo 1): la persona marcó la casilla, no se registró y no se enteró.
- **N-2. Mezcla de "tú" y voseo.** En un mismo bloque conviven "Indicá" (voseo) con "usa", "vuelve a aceptar" y "Recibes" (tú). El resto de la app usa "tú": unificar a "Indica tu número…".
- **N-3. Rangos de fijos y móviles de SUTEL** sin verificar (fallo 4).
- **N-4. La exclusión por número** (PRO-RN-23) es condición de entrada para INC-11 y debe planificarse en INC-09.
- **N-5. Revisión legal (D11).** Hay que actualizar `/legal/privacidad`: finalidad de marketing por WhatsApp, el negocio como responsable y SelloClub como encargado, y los derechos de acceso, rectificación, cancelación y oposición. Es condición para **lanzar** el módulo 2, no para hacer el merge de INC-07.

## Revisión PO de INC-08 "Promociones: CRUD y ciclo de vida"

Fecha: 2026-12-14 · Ya integrado en `main` (PR #11, commits `85b913a..5996122`) · Revisado con `git diff` y los archivos nuevos, contra §0.1 (permisos), §2.1, PRO-01, PRO-02 y PRO-03, PRO-RN-01 a 04, PRO-RN-28, CA-PRO-01 y CA-PRO-02, y las "Notas de INC-08" del DEV. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON CAMBIOS.** El modelo sigue §2.1 al pie de la letra, PRO-RN-04 se hace cumplir dos veces (Zod y CHECKs con `COALESCE(..., false)`), el estado efectivo se calcula al leer sin cron, RLS está forzado y las pruebas cubren la matriz de transiciones, los bordes de fecha, permisos, IDOR, CHECKs y RLS. Como ya está en `main`, el bloqueante B-1 se corrige en un PR de seguimiento **antes de empezar INC-11** (campañas).

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| §2.1: modelo `Promotion` (beneficio, vigencia, estado, plantilla, `createdById`) | ✔ Cumple | `prisma/schema.prisma` (`model Promotion`), migración `20261221000000_promotions/migration.sql:11-29`. `@@unique([id, business_id])` listo para la FK compuesta de `campaigns`. Cumpleaños fuera (P2), como corresponde. |
| PRO-01: crear un borrador con beneficio, vigencia y condiciones | ✔ Cumple | `service.ts:118-139`. Días locales del negocio, fin vencido rechazado con error de campo. |
| PRO-02: activar, pausar, reanudar y finalizar | ✔ Cumple | `service.ts:190-217`, fila bloqueada con `FOR UPDATE` (`service.ts:46-51`), doble clic sin efecto (`service.ts:203`). Confirmación en cada acción; "Finalizar" marcado como peligroso. |
| PRO-03: elegir un tipo | ✔ Cumple | Tarjetas de tipo en `nueva/page.tsx`; beneficios por plantilla en `domain.ts:115-121`, iguales a la tabla de §2.1. |
| PRO-RN-01: transiciones y edición por estado | ✔ Cumple (ver B-1) | Matriz en `domain.ts:35-40`; edición `ALL`/`LIVE`/`NONE` en `domain.ts:97-102`; campos bloqueados se ignoran en vivo (probado). |
| PRO-RN-02: fin automático al leer | ✔ Cumple | `effectiveStatus` en `domain.ts:56-67`; borde `endsAt = now` ya es ENDED (probado). |
| PRO-RN-03: campañas solo con estado efectivo ACTIVE | ✔ Cumple (preparado) | `canPrepareCampaign` en `domain.ts:70-72`. Se hará cumplir de verdad en INC-11, que **debe** llamarla dentro de la transacción de preparar y de marcar enviado. |
| PRO-RN-04: rangos del beneficio y fechas | ✔ Cumple | Zod (`schemas.ts:52-84`) + CHECKs (`migration.sql:45-61`). PERCENT entero 1-100, FIXED_AMOUNT > 0 en centavos, CUSTOM con texto ≤ 120, `starts_at < ends_at`. |
| PRO-RN-28: auditoría | ✔ Cumple | `promotion.created`, `activated`, `paused`, `resumed`, `ended`, `updated`, `duplicated`, sin texto libre en los metadatos (`service.ts:33-39`). Ver N-3 sobre las etiquetas. |
| CA-PRO-01: PERCENT = 0 → "El porcentaje debe estar entre 1 y 100" | ✔ Cumple | `es.ts` `errors.percentRange`; probado en unitaria e integración. |
| CA-PRO-02: ACTIVE con fin ayer → "Finalizada" y sin campañas | ✔ Cumple | Probado en `tests/integration/promotions.test.ts:141-162`: lista "Finalizada", sin transiciones ni edición, `canPrepareCampaign` falso. |
| §0.1: permisos | ✔ Cumple | `rbac.ts:30-32, 55-56, 82`. OWNER y MANAGER gestionan; super admin solo lee; el EMPLOYEE no ve la sección (menú oculto y FORBIDDEN → 404). Probado en unitaria e integración. |
| Aislamiento entre negocios | ✔ Cumple | IDOR → NOT_FOUND y RLS probados (`promotions.test.ts:222-280`). |
| Textos en "tú", móvil primero | ✔ Cumple | Sin voseo en `es.ts:391-480`. Formularios en una columna en el celular (`sm:grid-cols-2`), acciones con `flex-wrap`, entrada en "Más". |

**Fallos sobre las decisiones del desarrollador**

1. **(a) ACTIVE con inicio futuro se muestra "Programada" y no admite campañas.** ✔ **Aprobado para el MVP.** Es la lectura correcta de PRO-RN-03 ("estado efectivo ACTIVE"), y el aviso `scheduledHint` explica la situación. **Recomendación sobre las campañas de anuncio:** **no** permitirlas en INC-11. Con el límite de 2 mensajes al mes (D6), un anuncio previo gasta la mitad del cupo del cliente, y quien llega antes del inicio a pedir el descuento genera un conflicto en el mostrador. Lo registro como mejora **P1** ("Anunciar una promoción programada"), con tres condiciones: que empiece en 7 días o menos, que el mensaje incluya obligatoriamente la fecha de inicio (variable `{vigencia}`), y que el compositor lo etiquete como "Anuncio". Si el negocio necesita anunciar hoy, puede activar la promoción con inicio hoy.
2. **(b) Un DRAFT sigue DRAFT aunque sus fechas pasen.** ✔ **Aprobado.** Nunca se publicó y se puede corregir. Activarlo con el fin vencido da `END_IN_PAST`. Falta explicarlo en la pantalla (N-1).
3. **(c) `endsAt` exclusivo a las 00:00 locales del día siguiente al último.** ✔ **Aprobado.** El dueño piensa en "último día incluido" (así lo dice el hint `endDateHint`) y el sistema compara instantes sin ambigüedad. `lastDayOf` (`service.ts:61-63`) hace bien la conversión inversa.
4. **(d) Quitar la fecha de fin cuenta como extensión.** ✔ **Aprobado en la regla, ✘ en la forma (B-1).** Lógicamente es una extensión, pero hoy se logra **vaciando el campo** y es **irreversible**: después ya no se le puede volver a poner fecha (`domain.ts:108-112`) y la promoción queda vigente hasta que alguien recuerde "Finalizar".
5. **(e) Duplicar desde cualquier estado** (la spec solo hablaba de ENDED). ✔ **Aprobado.** Ampliarlo es útil: crear una variante de una promoción vigente (por ejemplo 15 % → 20 %) sin tocar la original, que no se puede editar libremente. La copia siempre es un borrador nuevo, con "(copia)" en el nombre, y la original no cambia (probado). Actualizo PRO-RN-01: "Cualquier promoción se puede duplicar como borrador nuevo".
6. **(f) `promotion:read` para el super admin y `promotion:manage` solo para OWNER y MANAGER.** ✔ **Aprobado.** Coincide con §0.1 ("✔ (lectura)"); manda el PO sobre el DEV §3. El aviso "Solo lectura" en la lista es correcto.

**Bloqueantes** (PR de seguimiento antes de INC-11)

- **B-1. Quitar el fin de una promoción publicada ocurre en silencio con solo vaciar el campo, y no tiene vuelta atrás.**
  - Dónde: `src/app/panel/[slug]/promociones/[promotionId]/page.tsx:122-129` (campo de fecha), `schemas.ts:24-28` y `105-109` (vacío u omitido = `null`), `service.ts:169-175` (`null` se guarda como "sin fin"). Además, como cada campo omitido se interpreta como "borrar", `updatePromotion(..., {})` sobre una publicada borra la descripción, las condiciones **y** el fin a la vez (lo confirma la prueba `promotions.test.ts:136`).
  - Riesgo: en el celular, un campo de fecha se vacía con un toque. El dueño cree que guardó la descripción y la promoción queda sin vencimiento para siempre, y los mensajes de campañas futuras dirán "sin fecha de fin".
  - **Corrección pedida:**
    1. En la edición en vivo, campo vacío u omitido = **conservar** el fin actual. Para quitarlo, una casilla explícita `noEnd` ("Sin fecha de fin") que solo se muestra si hoy tiene fin, con el hint "Si la marcas, la promoción no vencerá y no podrás volver a ponerle fecha. Para cortarla usa Finalizar."
    2. En `promotionLiveSchema`, `description` y `terms` omitidos (`undefined`) = conservar; solo una cadena vacía los borra.
    3. Auditar el cambio de fin en `promotion.updated` con `metadata.endsAt: { from, to }` (fechas, no texto libre).
    4. Pruebas: vaciar el campo conserva el fin; `noEnd=on` lo quita; `{}` no cambia nada; el registro de auditoría trae `from` y `to`.

**No bloqueantes**

- **N-1. Borrador con el fin vencido: el botón "Activar" desaparece sin explicación.** `availableTransitions` lo filtra (`domain.ts:86-88`) y la página no muestra ningún aviso (`[promotionId]/page.tsx:43-44`). Mostrar un `Alert` con `errors.activateEndInPast` ("La fecha de fin ya pasó: cámbiala antes de activar.") cuando `effectiveStatus === "DRAFT"` y el fin ya pasó.
- **N-2. "Pausar" en una programada.** El texto `confirm.PAUSED` dice "deja de estar vigente", pero una programada todavía no lo estaba. Usar "La promoción no entrará en vigencia hasta que la reanudes." cuando `effectiveStatus === "SCHEDULED"`.
- **N-3. El registro de auditoría muestra la clave cruda** ("promotion.activated"): faltan etiquetas en `src/components/audit/audit-table.tsx:4` (`ACTION_LABELS`). Agregar "Promoción creada / editada / activada / pausada / reanudada / finalizada / duplicada". Pasa lo mismo con las acciones de citas y consentimiento: conviene corregirlas juntas.
- **N-4. Ejemplo con moneda fija.** `es.ts:404` dice "₡2000" aunque el negocio use otra moneda. Usar un ejemplo sin símbolo ("Ej.: 2000 de descuento en tu próxima visita") o formatearlo con la moneda del negocio.
- **N-5. Texto sin usar.** `errors.changedMeanwhile` (`es.ts:478`) no se usa en ningún lado: quitarlo o usarlo.
- **N-6. Para INC-11:** `canPrepareCampaign` debe evaluarse con la fila bloqueada (`FOR UPDATE`) al preparar **y** al marcar cada envío (PRO-RN-03 y el caso "Promoción PAUSED con campaña a medias" de §2.6). Agregar una prueba de que pausar o finalizar bloquea "Lo envié" en una campaña ya preparada.

## Revisión PO de INC-09 "Segmentos y contactables + lista no contactar"

Fecha: 2026-12-14 · Rama `feature/segmentos` (cambios sin commit) · Revisado con `git diff`, `git status` y los archivos nuevos (`messaging/segments-domain.ts`, `segments.ts`, `exclusions.ts`, migración `20261222000000_contact_exclusions`, `/promociones/segmentos`, `/promociones/no-contactar`, ficha del cliente, `tests/unit/messaging-segments.test.ts`, `tests/integration/segments.test.ts`) contra PRO-04, PRO-05, PRO-RN-05 a 07, 23, 25, 26, CA-PRO-03, CA-PRO-04, N-4 de INC-07 y N-8 de INC-03, y las "Notas de INC-09" del DEV. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES. No hay bloqueos.** Las definiciones de la tabla de segmentos están en SQL dentro de `withTenant`, en la zona del negocio y sin anonimizados; el cálculo de contactables es puro y probado; la lista "no contactar" va por número, con historial protegido por trigger, RLS forzado y auditoría sin el teléfono.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| PRO-04: elegir segmento y ver contactables | ✔ Cumple | `/promociones/segmentos`: formulario GET con los parámetros del PO por defecto, "Segmento: N · Contactables: M". Enlace desde la lista y desde el detalle con el segmento sugerido por tipo. |
| PRO-05: por qué se excluye | ✔ Cumple (ver N-3) | Desglose con los 5 motivos, siempre visibles aunque estén en 0. La sugerencia de §2.6 aparece con 0 contactables, en "tú" ("Invita a tus clientes…"). |
| Tabla de segmentos (`ALL`, `FREQUENT`, `NEW`, `INACTIVE`, `MIN_VISITS`, `NEAR_REWARD`, `REWARD_AVAILABLE`) | ✔ Cumple | `segments.ts` `membersSql`. Defaults F=3/D=90, D=30, D=45, N=5/D=180, K=2 (Zod, `schemas.ts`). `minDays ≤ days`. BIRTHDAY no existe (P2), como corresponde. |
| Definición de actividad (días, no eventos) | ✔ Cumple, con fallo (5) | Unión de `customer_visit_days` (visitas no anuladas) y días locales con STAMP; `count(DISTINCT día)`. |
| PRO-RN-05: segmento ≠ contactables | ✔ Cumple, con fallo (4) | `computeReach`: consentimiento GRANTED vigente ∩ E.164 igual al consentido ∩ fuera de la lista ∩ frecuencia, y deduplicación. Segmento = contactables + desglose. |
| PRO-RN-06: conteo en vivo | ✔ Cumple | Se recalcula en cada "Calcular". El snapshot es de INC-11. |
| PRO-RN-07: SQL en `withTenant` + prueba por segmento con bordes | ✔ Cumple | Pruebas con día D exacto y D+1, anonimizados, recompensa pendiente, programa inactivo, varios sellos el mismo día, visita anulada. Falta un borde (N-2). |
| PRO-RN-23: exclusión por número (OWNER/MANAGER) | ✔ Cumple | `contact_exclusions`: CHECK E.164, índice único parcial (una vigente por número), trigger que solo admite "quitar", RLS `FORCE`. Motivo con códigos fijos (sin texto libre). Desde la lista y desde la ficha. |
| PRO-RN-25: límite de frecuencia | ⚠ Regla lista, fuente pendiente | `withinFrequencyLimit` (2 en 30 × 24 h, ≥ 7 × 24 h) probado en los bordes. `campaignSendHistory` devuelve vacío porque no hay campañas: **TODO(INC-11)** aceptado (ver fallo 3). |
| PRO-RN-26: deduplicación por número | ✔ Cumple | Gana el perfil más reciente entre los que pasaron 1-4; si el más reciente no tiene consentimiento, cuenta el otro (probado). |
| CA-PRO-03: "Segmento: 10 · Contactables: 2", desglose 8 | ✔ Cumple | Probado en unitaria e integración (6 NO_CONSENT + 1 INVALID_PHONE + 1 EXCLUDED). |
| CA-PRO-04: 8/10 con K=2 en "Cerca"; 10/10 con premio en "Con premio sin canjear" | ✔ Cumple | `segments.test.ts` (NEAR_REWARD y REWARD_AVAILABLE). |
| INC-07 N-4: exclusión por número antes de INC-11 | ✔ Resuelto | `activeExcludedPhonesTx` queda disponible para la revalidación de PRO-RN-18 en INC-11. |
| INC-03 N-8: `guest_phone` nunca entra | ✔ Cumple | Los segmentos solo leen `customer_business_profiles`; prueba explícita con citas de invitado y números consentidos en otros perfiles. |
| Datos personales mínimos | ✔ Cumple | `previewSegment` devuelve solo números; `sampleContactable` (`promotion:manage`) solo `{ profileId, firstName }` (probado con `toEqual`). Auditoría `contact_exclusion.added/removed` sin el teléfono. |
| Permisos y aislamiento | ✔ Cumple, con fallo (6) | Matriz probada en unitaria e integración; IDOR → NOT_FOUND y RLS probados. |
| Textos en "tú", etiquetas honestas, móvil primero | ✔ Cumple (ver N-4) | Sin voseo en los textos nuevos de `es.ts`. Controles de 44 px (`min-h-11`, `h-11`), botón "Calcular" a todo el ancho en el celular, lista en tarjetas con `flex-wrap`, quitar con confirmación. |

**Fallos sobre las preguntas y decisiones del desarrollador**

1. **¿La anonimización debe quitar el número de "no contactar"?** ✘ **No. Se conserva.** La lista es una **lista de supresión**: existe para respetar la **oposición** del titular del número (derecho de oposición, Ley 8968), y borrarla al anonimizar tendría el efecto contrario: si esa persona (u otra con el mismo número) se vuelve a registrar y acepta, el negocio la contactaría pese a la oposición anterior. Guarda el mínimo indispensable (número, código de motivo y fechas), sin nombre ni vínculo al perfil más allá del `profileId` del evento de auditoría, que tras la anonimización ya no identifica a nadie. Condiciones:
   - la anonimización **no** toca `contact_exclusions` (el trigger ya impide borrarlas) y la ficha anonimizada no ofrece "No contactar" (ya es así);
   - agregar una prueba: anonimizar a un cliente con el número en la lista deja la exclusión vigente y el número sigue fuera de los contactables si otro perfil lo usa (N-1);
   - la política de privacidad (INC-07 N-5, D11) debe mencionar que el número se conserva en la lista de supresión para respetar la oposición. Si el titular pide expresamente que se borre también de la lista, el OWNER lo quita a mano (queda en el historial). La revisión legal puede cambiar esto.
2. **NEAR_REWARD con una recompensa AVAILABLE en otra tarjeta.** ✔ **Se mantiene por tarjeta.** La tabla dice "una tarjeta ACTIVE … sin recompensa AVAILABLE": la condición es de la tarjeta. Si al cliente le faltan 2 sellos en la tarjeta B, el mensaje "te faltan 2 sellos" es verdadero aunque tenga un premio en la tarjeta A, y ese cliente también aparece en "Con premio sin canjear", que es lo correcto. La deduplicación de PRO-RN-26 evita el doble mensaje dentro de una campaña. Aclaro la tabla: "con **esa** tarjeta sin recompensa AVAILABLE".
3. **Límite de frecuencia por número o por perfil.** ✔ **Por número, y en INC-11 también por perfil (unión).** La regla protege a la **persona** que recibe los mensajes, y la persona es el número (la misma lógica que la deduplicación). Pero contar solo por número deja un hueco: si el cliente cambia de teléfono y vuelve a aceptar, el número nuevo arranca con el cupo lleno. Pedido para INC-11: `sendsByPhone` cuenta los envíos cuyo `phone_e164` es el número **o** cuyo `profile_id` es alguno de los perfiles del segmento con ese número (unión, sin contar dos veces el mismo envío), con una prueba de cambio de número.
4. **Precedencia NO_CONSENT → INVALID_PHONE → EXCLUDED → FREQUENCY_LIMIT → DUPLICATE_PHONE.** ✔ **Aprobada.** Va de la base legal a lo operativo y hace que el desglose sume exactamente la diferencia (CA-PRO-03). Que un número de la lista sin consentimiento cuente como "Sin consentimiento" es correcto: la causa primera es la falta de base legal.
5. **Sellos de una cita con la asistencia anulada cuentan como actividad.** ✔ **Aprobado para el MVP.** Es la definición literal (actividad = STAMP o visita no anulada) y es coherente con CIT-RN-15: anular la asistencia **no** revierte el sello. El impacto es mínimo (un día de actividad de más en un caso raro). Si en P1 el ajuste manual pasa a enlazarse con la cita, se revisa. Falta probarlo (N-2).
6. **Permisos.** ✔ **Aprobados:** `contact:exclude` solo OWNER y MANAGER (PRO-RN-23; ni el EMPLOYEE ni el super admin); ver la lista con `consent:read` (OWNER, MANAGER, super admin en lectura: es un dato de consentimiento); segmentos con `promotion:read` (solo números); ejemplo con `promotion:manage` (único que devuelve un nombre). No crear `consent:manage`: la división de INC-07 (`consent:read` / `consent:withdraw`) es la vigente; actualizo la referencia de PRO-RN-22 en una próxima versión del documento. El EMPLOYEE sigue registrando "respondió BAJA" como retiro del consentimiento, que también saca al cliente de los contactables.
7. **"Los últimos D días" inclusivo (de hoy − D a hoy).** ✔ **Aprobado.** Es lo que pide PRO-RN-07 ("día D exacto" dentro) y deja a INACTIVE como complemento exacto (última actividad **anterior** a hoy − D), sin huecos ni solapes: con D = 45, quien vino hace 45 días no es inactivo y quien vino hace 46 sí. Aclaro la tabla: "en los últimos D días (de hoy − D a hoy, ambos incluidos, en fechas del negocio)".

**Bloqueantes**

Ninguno.

**No bloqueantes**

- **N-1. Prueba de anonimización + lista** (fallo 1): anonimizar a un cliente cuyo número está en la lista deja la fila vigente (`removed_at IS NULL`), y un perfil nuevo con ese número y consentimiento cuenta como `EXCLUDED`.
- **N-2. Bordes que faltan probar:** (a) un sello STAMP de una cita con la asistencia anulada cuenta como día de actividad (fallo 5); (b) INACTIVE para un perfil cuya única actividad es un sello (sin visita).
- **N-3. Distinguir "se dio de baja" dentro de "Sin consentimiento".** PRO-05 menciona la baja como motivo propio. Sin cambiar la precedencia ni la suma, mostrar debajo de "Sin consentimiento de WhatsApp" una línea secundaria "de ellos, N se dieron de baja" (WITHDRAWN frente a NONE). Ayuda al dueño a entender si el problema es que nadie aceptó o que la gente se está yendo. P1 si complica.
- **N-4. Copy.**
  - `segments.kinds.ALL.hint` "Todos tus clientes (sin datos eliminados)." es confuso: usar "Todos tus clientes, salvo los que pidieron eliminar sus datos."
  - `segments.frequencyNote` dice "por cliente": usar "por número de WhatsApp" para que coincida con la regla (fallo 3), y hasta INC-11 agregar "Se aplica cuando empieces a enviar campañas." para no sugerir que hoy ya está filtrando.
  - `exclusions.removeTitle` muestra el número completo en el diálogo: está bien (solo OWNER/MANAGER), no cambiar.
- **N-5. Etiquetas de auditoría** (sigue INC-08 N-3): agregar "Número agregado a no contactar" y "Número quitado de no contactar" para `contact_exclusion.added/removed` en `ACTION_LABELS` de `src/components/audit/audit-table.tsx`.
- **N-6. Para INC-11:** la revalidación de PRO-RN-18 al abrir WhatsApp debe usar la misma `exclusionReasonOf` (consentimiento, teléfono, lista y frecuencia) con la fila del destinatario bloqueada, para que el motivo mostrado ("Excluido: retiró consentimiento", "Excluido: no contactar") coincida con el desglose de INC-09.

## Verificación PO de la revisión de INC-08

Fecha: 2026-12-15 · Rama `fix/promociones-revision` (sin commit) · Revisado con `git diff` y `live-edit-form.tsx`. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO.** B-1 queda resuelto tal como se pidió, y N-1, N-2, N-4 y N-5 también. El cambio en el helper compartido es opcional y no afecta a otros formularios. Se puede abrir el PR (con `npm test`, `lint` y `typecheck` en verde) antes de empezar INC-11.

| Punto | Estado | Evidencia |
|---|---|---|
| B-1.1 Fecha vacía u omitida conserva el fin; casilla "Sin fecha de fin" explícita | ✔ | `nextLiveEndsAt` (`domain.ts`): `noEnd` manda sobre la fecha y, si no hay fecha, se usa la actual. Después se valida con `isEndsAtExtension`. `LiveEditForm` muestra la casilla solo si hay fin, desactiva la fecha al marcarla, y sin fin actual muestra `noEndCurrent` en lugar del campo. |
| B-1.1 Aviso de que es irreversible | ✔ | `fields.noEndHint`, con el texto exacto pedido, va junto a la casilla. |
| B-1.2 `description`/`terms` omitidos se conservan; `""` los borra | ✔ | `liveText` en `schemas.ts` (`undefined` = conservar, `""` o solo espacios = `null`). `service.ts` ya no usa `?? null`. La acción envía estos campos vacíos con `keepEmpty`. El borrador no cambia: `schemas.ts:78-79` sigue convirtiendo en `null`. |
| B-1.3 Auditoría `metadata.endsAt {from,to}` | ✔ | Solo se registra cuando el fin cambia (ISO o `null`). No guarda texto libre. |
| B-1.4 Pruebas | ✔ | Integración: vaciar la fecha (`undefined`, `""`, `"   "`, `null`) conserva el fin; `noEnd=on` lo quita y se audita con from/to; extender la fecha también se audita; `{}` no cambia nada; los textos omitidos se conservan y `""` los borra. Unitarias: `nextLiveEndsAt`, `promotionLiveSchema`, y `formToObject` con y sin `keepEmpty`. |
| Helper `formToObject` (`validation.ts`) | ✔ | El parámetro es opcional y por defecto vale `keepEmpty = []`, así que sin él el comportamiento es el mismo de siempre. La única llamada con `keepEmpty` es `updatePromotionAction`. Las otras ~40 llamadas no cambiaron, y una prueba unitaria confirma que sin la opción el vacío sigue siendo `undefined`. |
| N-1 Borrador con el fin vencido | ✔ | `endPassed` en la vista y un `Alert` de advertencia con `errors.activateEndInPast`. Probado. |
| N-2 Pausar una programada | ✔ | Usa `confirm.PAUSED_SCHEDULED` cuando `effectiveStatus === "SCHEDULED"`. |
| N-3 Etiquetas de auditoría | ✔ (INC-09) | No forma parte de esta revisión. |
| N-4 Ejemplo sin símbolo de moneda | ✔ | "Ej.: 2000 de descuento en tu próxima visita". |
| N-5 `changedMeanwhile` | ✔ | Se quitó y no queda ninguna referencia. |
| UI/UX: objetivos de 44 px | ✔ | `PROMO_FORM_CONTROLS` (h-11 y 16 px en el celular), botones `lg` (h-12), enlaces "Volver" con `min-h-11`, etiqueta de la casilla con `min-h-11`, enlace estirado a toda la tarjeta en la lista. |
| UI/UX: etiquetas y errores junto al campo | ✔ | Todos los campos usan `TextField`, `TextAreaField` o `CheckboxField` con etiqueta. `fieldError("endDate")` aparece bajo la fecha. |
| UI/UX: estado de carga | ✔ | `SubmitButton pendingText={s.saving}` ("Guardando…"). |
| UI/UX: textos en "tú" | ✔ | Los textos nuevos de `es.ts` no usan voseo. |
| UI/UX: sin colores ni fuentes nuevos | ✔ | Solo se usan tokens existentes (`muted`, `Alert tone="warning"`, `Button size="lg"`). |

**Observaciones (no bloqueantes):**
- Marcar "Sin fecha de fin" no pide confirmación aparte; se apoya en el aviso. Es suficiente para el MVP.
- N-6 sigue pendiente para INC-11.

## Revisión PO de INC-10 "Compositor, variables y vista previa"

Fecha: 2026-12-15 · Rama `feature/compositor-mensajes` (cambios sin commit) · Revisado con `git status`, `git diff` y los archivos nuevos (`messaging/composer-domain.ts`, `messaging/campaigns.ts`, migración `20261223000000_campaigns`, `/promociones/[promotionId]/campanas/**`, `tests/unit/messaging-composer.test.ts`, `tests/integration/campaigns.test.ts`, `es.ts`) contra PRO-06, PRO-07, PRO-RN-03, 06, 08 a 13 y 19, CA-PRO-05, CA-PRO-14, los casos de §2.6 y los fallos anteriores, y las "Notas de INC-10" del DEV. No ejecuté las pruebas: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, sin bloqueantes.** La división INC-10 (borrador) / INC-11 (preparar y enviar) es correcta y no hay envío posible. El renderizador es puro, de una sola pasada y seguro: una plantilla inválida, sin fin o demasiado larga **nunca** produce texto (`renderMessage` devuelve el problema). Las notas N-1 y N-2 son condiciones de entrada para INC-11. Se puede abrir el PR (con `npm test`, `lint` y `typecheck` en verde).

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| PRO-06: redactar con variables y ver con un cliente real | ✔ | Chips que insertan en el cursor (`composer.tsx:73-85`), burbuja con `renderMessage` en cada tecla y el primer nombre de un contactable real (`sampleContactable`). |
| PRO-07 y CA-PRO-05: variable inválida o dato faltante | ✔ | `checkTemplate` (`composer-domain.ts:80-90`): "Variable desconocida: {descuento}" (también mayúsculas, espacios y `{}`), llaves sueltas, solo variables. Error de campo en el servidor y en línea al salir del campo. Probado en unitarias e integración. |
| PRO-RN-03: solo promociones en estado efectivo ACTIVE | ✔ | `lockActivePromotion` con `FOR SHARE` al crear y editar; programada, pausada, finalizada y borrador rechazadas (probado). Eliminar un borrador se permite en cualquier estado. |
| PRO-RN-06: conteo en vivo | ✔ | `previewCampaign` reutiliza `previewSegment`; pausa de 400 ms y respuestas viejas descartadas; `aria-live` + `aria-busy`. El congelado es de INC-11. |
| PRO-RN-08: las 5 variables | ✔ | `{fecha_vencimiento}` con `endsAt − 1 ms` en la zona del negocio ("24 de diciembre"), coherente con el fin exclusivo aprobado en INC-08 (c). `{beneficio}` = `benefitLabel`. |
| PRO-RN-09: sin fin | ✔ | Error en "tú" y chip deshabilitado con la explicación. Actualicé el texto de la regla a "tú". |
| PRO-RN-10: 600, ni vacío ni solo variables | ✔ (ver N-1, fallo 3) | Peor caso con un nombre de 40 unidades UTF-16 (`FIRST_NAME_MAX`, el mismo límite que aplica `firstName`), con el pie. CHECK en la base sobre la plantilla. |
| PRO-RN-11: pie fijo | ✔ | "Responde BAJA si no quieres recibir más promociones de {nombre_negocio}." En "tú", tras una línea en blanco, no se guarda (se agrega siempre al renderizar) y la UI dice que no se edita. Actualicé el texto de la regla a "tú". |
| PRO-RN-12: vista previa real o de ejemplo, con contador | ✔ | "Así lo vería {nombre}, un cliente contactable de este segmento." o "No hay clientes contactables: la vista previa usa datos de ejemplo." (María). Contador con el largo de peor caso y su explicación. |
| PRO-RN-13: escape y nombre | ✔ | `waMeUrl` con `encodeURIComponent`; `firstName` quita control y formato (incluido el override bidireccional), trunca a 40 sin partir un emoji; vacío → "cliente". |
| CA-PRO-14: enlace wa.me | ✔ | `https://wa.me/50688881234?text=…`; rechaza números que no son E.164. |
| PRO-RN-19: etiquetas honestas | ✔ (n/a métricas) | No hay métricas en INC-10. Las etiquetas existentes son honestas: "Borrador", "Preparar envío" deshabilitado con su motivo, "datos de ejemplo" cuando lo son, y la sección dice "Por ahora se guardan como borradores". |
| §2.6 "Segmento con 0 contactables" | ✔ | "Preparar" deshabilitado con "Invita a tus clientes…". |
| Datos personales mínimos | ✔ | La vista previa devuelve solo el primer nombre (sin id ni apellidos: probado con `not.toContain`). Auditoría `campaign.created/updated/deleted` con promoción, segmento, parámetros y `messageChanged` (booleano): nunca el texto (probado). Etiquetas en `ACTION_LABELS`. |
| Consentimiento v2 ("como máximo 2 mensajes al mes") | ✔ | INC-10 no envía nada, así que no lo contradice. El pie ("Responde BAJA") coincide con el "cómo" del texto v2. El límite se aplica al preparar (INC-11). |
| Permisos, IDOR y RLS | ✔ | Lista con `promotion:read`; crear, editar, eliminar y vista previa con `promotion:manage`; EMPLOYEE → FORBIDDEN; otro negocio → NOT_FOUND; FK compuesta; RLS `FORCE`; CHECKs probados. |
| Textos en "tú" | ✔ | Sin voseo en `es.ts` (campañas), ni en el pie ni en los errores. |
| UI/UX móvil primero | ✔ (ver N-3, N-4) | Chips `h-11`, botones `lg`, "Volver" `min-h-11`, textarea de 16 px en el celular, una columna en el celular (`lg:grid-cols-2`), etiqueta visible y ayuda persistente, error debajo del campo, eliminar con confirmación, "Guardando…", color + texto en el contador. |

**Fallos sobre las preguntas y decisiones del desarrollador**

1. **¿Editar un borrador con la promoción pausada?** ✔ **Se mantiene: no se edita, solo se elimina.** Pausar significa "detener esta promoción"; si se reanuda, el borrador vuelve a ser editable sin perder nada, y el texto "Reanúdala para crear o editar campañas" lo dice con honestidad. Abrir la edición en pausa obliga a decidir qué pasa con la validación (`{fecha_vencimiento}`, vigencia) en un estado que no se puede preparar: no aporta en el MVP. **Pero** hoy, en pausa, la pantalla del borrador solo muestra el aviso y "Eliminar": el dueño no puede leer el mensaje completo antes de decidir borrarlo (N-3).
2. **¿Bloquear "Guardar borrador" con 0 contactables?** ✔ **No. Se permite guardar.** El borrador no contacta a nadie, el consentimiento puede llegar después (y la sugerencia "Invita a tus clientes…" empuja a eso), y el alcance se recalcula y congela al preparar (PRO-RN-06). Bloquear el guardado haría perder el trabajo de redacción.
3. **¿Contar caracteres visibles (un emoji = 1)?** ✘ **No. Se sigue contando en UTF-16.** El límite de 600 existe por el enlace de wa.me (PRO-RN-10), y ahí un emoji pesa **más** que una letra (4 bytes, 12 caracteres codificados); UTF-16 es la medida conservadora, coincide con `maxlength` del navegador y con el `FIRST_NAME_MAX` del peor caso. Contar grafemas permitiría mensajes con muchos emojis que sí se acercan a los límites de la URL. Para que no confunda, agregar la aclaración en el contador (N-4).
4. **Peor caso de 600 con un nombre de 40.** ✔ **Correcto para el nombre** (es el máximo real de `firstName`, en las mismas unidades, y la prueba con nombres largos, emojis y caracteres de formato lo respalda). ✘ **Incorrecta la premisa** "los demás valores son fijos para la promoción": no lo son (N-1).
5. **"Preparar envío" deshabilitado con "Disponible pronto".** ✔ **Aprobado.** Es honesto: el botón no hace nada, lo dice, y la sección aclara "Por ahora se guardan como borradores"; además enseña el flujo completo (F-PRO-1, paso 5). El módulo 2 no se lanza sin la revisión legal (D11) ni sin INC-11, así que no llega a un negocio real así. Ajuste de copy en N-4.
6. **Modelo con `prepared_at`/`prepared_by_id` ya creados y el pie sin guardar.** ✔ **Aprobado.** El pie se agrega siempre al renderizar, así que no se puede editar ni olvidar. El texto renderizado de cada destinatario se congela en INC-11 (`CampaignRecipient.renderedMessage`).

**Bloqueantes**

Ninguno.

**No bloqueantes**

- **N-1. Un borrador válido puede dejar de serlo (condición de entrada de INC-11).** `{fecha_vencimiento}` cambia si se extiende `endsAt` (permitido en ACTIVE y PAUSED: "1 de mayo" → "30 de septiembre" suma 7 caracteres por uso), deja de existir si se marca "Sin fecha de fin", y `{nombre_negocio}` cambia si el negocio edita su nombre (`updateBusiness`). `renderMessage` falla de forma segura, pero hoy nada se lo dice al dueño.
  **Corrección:**
  1. En INC-11, "Preparar envío" vuelve a ejecutar `validateTemplate` con el contexto **actual** dentro de la transacción con la promoción bloqueada, y si falla devuelve el error del campo `messageTemplate` sin crear destinatarios.
  2. En `listPromotionCampaigns`, calcular `problem` de cada DRAFT con `validateTemplate(c.messageTemplate, promotionContext(p, b))` y mostrar en la lista un `Alert tone="warning"` "Este borrador necesita cambios: {error}". En el compositor, mostrar ese error al cargar (no solo al salir del campo).
  3. Corregir el comentario de `composer-domain.ts:11-12` y la nota del DEV: "los demás valores son fijos **al guardar**; se revalidan al preparar".
  4. Prueba de integración: un borrador con `{fecha_vencimiento}` + "Sin fecha de fin" en la promoción → la lista lo marca y (INC-11) preparar responde VALIDATION.
- **N-2. Para INC-11, el resto del orden de validación al preparar:** promoción con `FOR UPDATE` y `canPrepareCampaign` (INC-08 N-6), `campaign:send`, segmento re-validado con `campaignSegmentInput`, límite de 100, frecuencia por número y por perfil (INC-09, fallo 3) y el texto renderizado por destinatario con su `firstName`.
- **N-3. Ver el borrador en solo lectura cuando la promoción no está vigente** (fallo 1). En `composer-page.tsx` (rama `!data.canCompose`), mostrar debajo del aviso el segmento con `segmentHint` y el mensaje completo (`whitespace-pre-wrap`, y mejor aún la burbuja con el ejemplo), antes de "Eliminar borrador".
- **N-4. Copy.**
  - `campaigns.counterHint`: "Incluye el pie de baja y un nombre de cliente de 40 caracteres, el más largo posible. Los emojis cuentan como 2." ("letras" no es exacto: son caracteres).
  - `campaigns.prepareSoon`: "Aún no disponible: pronto podrás preparar el envío y abrir WhatsApp cliente por cliente." (no prometer "la próxima versión").
  - Con 0 contactables, la nota bajo "Preparar envío" muestra solo la sugerencia: mostrar las dos líneas (la sugerencia y `prepareSoon`) para que no parezca que el único motivo es el alcance.
- **N-5. Una campaña no DRAFT abierta por URL** (`/campanas/[campaignId]`) muestra el compositor editable y falla al guardar con "Solo se puede cambiar o eliminar un borrador". Hoy no hay campañas PREPARED; en INC-11, si `campaign.status !== "DRAFT"`, redirigir al detalle de la campaña preparada.

---

## Revisión PO de INC-11 "Envío manual asistido (wa.me), frecuencia y deduplicación"

Fecha: 2026-12-15 · Rama `feature/envio-whatsapp` (cambios sin commit) · Revisado con `git status`, `git diff` y los archivos nuevos (`messaging/send-domain.ts`, `messaging/campaign-send.ts`, `segments.ts`, migración `20261224000000_campaign_recipients`, `cards/service.ts`, `/campanas/**` con `envio/page.tsx`, `recipient-list.tsx` y `prepare-button.tsx`, `tests/unit/messaging-send.test.ts`, `tests/integration/campaign-send.test.ts`, `es.ts`) contra PRO-08, 09, 10 y 14, PRO-RN-03, 05, 14 a 19 y 25 a 29, CA-PRO-06 a 10, 13 y 14, los casos de §2.6, los pendientes de INC-08 (N-6), INC-09 (fallo 3, N-6) e INC-10 (N-1, N-2, N-5), la promesa del texto de consentimiento v2 y las "Notas de INC-11" del DEV. No ejecuté las pruebas ni probé en un navegador o un teléfono: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON CAMBIOS (3 bloqueantes pequeños).** El flujo es el que pedí: snapshot con tope de 100, acciones individuales, "Lo envié" solo después de abrir, revalidación con bloqueo antes de abrir, auditoría sin número ni texto, métricas honestas y aviso nocturno que no bloquea. Los bloqueantes no son de seguridad: dos hacen que se cumpla de verdad la promesa al cliente ("como máximo 2 mensajes al mes") y el tercero corrige una instrucción que hoy no funciona. Con B-1 a B-3 corregidos y probados (más `npm test`, `lint` y `typecheck` en verde), se puede abrir el PR sin otra revisión del PO.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| PRO-08 y PRO-RN-14: preparar, snapshot y tope de 100 | ✔ | `prepareCampaign` (`campaign-send.ts:107-176`): promoción `FOR UPDATE`, campaña `FOR UPDATE`, borrador revalidado, contactables en la misma transacción, 100 más recientes, mensaje renderizado por destinatario. Idempotente y probado (también a la vez). Trigger que impide cambiar número o mensaje. |
| PRO-RN-03: pausar o finalizar bloquea | ⚠ (B-1) | Abrir y marcar se bloquean con la fila de la promoción bloqueada (INC-08 N-6 ✔). Pero también bloquea "Lo envié" de un chat **ya abierto**: si se pausa entre abrir y confirmar, un mensaje que sí salió queda sin registrar y no cuenta para la frecuencia. |
| PRO-RN-05: segmento ≠ contactables | ✔ | Misma fuente (`segmentReachTx`) para el conteo en vivo, la vista previa y preparar; la confirmación muestra "Segmento · Contactables". |
| PRO-RN-15: abrir no es enviar | ✔ | OPENED con hora solo la primera vez; auditoría solo la primera. Ver N-2 sobre el botón de respaldo. |
| PRO-RN-16: individual, sin "marcar todos", deshacer 10 min | ✔ | No existe ninguna acción masiva (servicio, acciones ni UI). Ventana [marca, marca + 10 min) con la hora de la base, probada en el borde. |
| PRO-RN-17 y CA-PRO-06: "Lo envié" exige OPENED | ✔ | `canApply("MARK_SENT")` solo desde OPENED, CHECK en la base (`marked_sent_at ≥ opened_at`) y el botón solo aparece en OPENED. Probado. |
| CA-PRO-07: abierto ≠ enviado | ✔ | Probado en unitaria e integración. |
| PRO-RN-18 y CA-PRO-08: revalidar antes de abrir | ✔ | `recheckTx` con el destinatario `FOR UPDATE`, la misma `exclusionReasonOf` de INC-09 (INC-09 N-6 ✔) y "el número preparado sigue siendo el del perfil". Queda EXCLUDED, se audita, no se devuelve enlace y la pestaña en blanco se cierra. "Excluido: retiró el consentimiento". Probado. |
| PRO-RN-19: etiquetas honestas | ✔ (ver N-1) | "Preparados", "Abiertos en WhatsApp", "Marcados como enviados (confirmado por ti)", "Saltados / excluidos", "N de M marcados como enviados". En "tú". "Entregó" y "leyó" solo aparecen negados en la nota honesta ("No sabemos si el mensaje se entregó o se leyó"), lo que es correcto. La insignia de estado "Lo enviaste" no cumple el espíritu de la regla (N-1). |
| PRO-RN-25, CA-PRO-09 y promesa del consentimiento v2 | ⚠ (B-2) | La regla y la fuente real funcionan (2 en 30 días, 7 días entre envíos, unión por número y perfil, INC-09 fallo 3 ✔, probado). Pero solo cuenta MARKED_SENT: si el dueño abre el chat, envía y se olvida de tocar "Lo envié", el cliente puede recibir más de 2 mensajes al mes, y lo mismo si abre al mismo cliente en dos campañas antes de confirmar. |
| PRO-RN-26 y CA-PRO-10: deduplicación | ✔ | Únicos `(campaign_id, profile_id)` y `(campaign_id, phone_e164)`, y el perfil más reciente gana. Probado. |
| PRO-RN-27: anonimización y exportación | ✔ | PENDING y OPENED → EXCLUDED (ANONYMIZED); número y mensaje borrados en todas sus filas; métricas conservadas; `campaignMessages` en la exportación. Probado, también el trigger. |
| PRO-RN-28: auditoría | ✔ | `campaign.prepared` y `closed` solo con conteos; `campaign_recipient.*` con campaña, perfil y estados, nunca el número ni el texto (probado). Etiquetas en `ACTION_LABELS`. |
| PRO-RN-29: aviso nocturno | ✔ | Diálogo con "Abrir de todos modos" (abre dentro del toque), "Esperar" y "No volver a avisarme en esta sesión". No bloquea. Zona del negocio, probado en los bordes. |
| CA-PRO-13: permisos e IDOR | ✔ | `campaign:send` solo OWNER y MANAGER; EMPLOYEE → FORBIDDEN; otro negocio → NOT_FOUND; super admin solo métricas; RLS `FORCE`. Probado. |
| CA-PRO-14: enlace wa.me | ✔ | Ya aprobado en INC-10; `waMeUrl` con el E.164 y el mensaje preparado. |
| §2.6 casos excepcionales | ✔ | Pestaña bloqueada → botón de respaldo; recordatorio "Si alguien responde BAJA, regístralo aquí" con enlaces; edición posterior no cambia el snapshot; 0 contactables → bloqueado con la sugerencia; promoción pausada → aviso y "Abrir" deshabilitado; legados no contactables (D4). |
| INC-10 N-1, N-2 y N-5 | ✔ | Borrador revalidado al preparar (VALIDATION en `messageTemplate`, probado) y `problem` visible en el compositor; orden de validación de N-2; campaña no DRAFT → redirige a `/envio`. |
| Datos personales mínimos | ✔ | Lista con primer nombre y número enmascarado (`+506 •••• 1234`, otros países `•••• 1234`) solo con `campaign:send`. El número completo solo viaja dentro del enlace wa.me tras revalidar. |
| UI móvil primero | ✔ | Botones `lg` (48 px) a todo el ancho en el celular, nombre `min-h-11`, casilla `size-5` dentro de una etiqueta `min-h-11`, `touch-action: manipulation`, estado con texto y color, `role="progressbar"`, foco al siguiente. |
| Pruebas | ✔ unitarias e integración · ✘ E2E | Cobertura completa de las reglas. Falta el E2E de §2.7, punto 7 (N-3). |

**Fallos sobre las preguntas del desarrollador**

1. **Anonimizar borra el número de los destinatarios, y un perfil nuevo con ese número no hereda el cupo de frecuencia.** ✔ **Aceptado.** Anonimizar es un pedido de supresión: conservar el número (o un hash, que sigue siendo dato personal) para el cupo no tiene base. El riesgo es bajo, porque el perfil nuevo necesita un consentimiento nuevo y expreso (un evento nuevo, PRO-RN-23), y eso es una relación nueva. Si la persona no quiere que la contacten, la herramienta es la lista "no contactar", que sí sobrevive (INC-09 fallo 1). La política de privacidad (D11) debe decirlo así.
2. **¿"Abiertos en WhatsApp" cuenta a quienes después se saltaron o se excluyeron?** ✔ **Sí.** La métrica dice "se abrió el chat al menos una vez", y eso sigue siendo cierto. Es la lectura honesta: si un destinatario abierto y saltado desapareciera de "Abiertos", la suma parecería un error. Las cuatro cifras no tienen que sumar lo mismo, y ninguna afirma un envío.
3. **Los que quedan fuera por el tope no se guardan (solo el diálogo, el aviso y la auditoría).** ✔ **Suficiente para el MVP**, con la corrección de copy de B-3: hoy la instrucción "prepáralos en otra campaña" no funciona si se sigue al pie de la letra. P1: al preparar, dejar fuera a quien ya está PENDING u OPENED en otra campaña en curso (motivo nuevo "en otra campaña en curso" en el desglose).
4. **¿Saltar y deshacer con la promoción en pausa?** ✔ **Sí, y amplío:** también "Lo envié" de un chat **ya abierto** (B-1). La pausa detiene el contacto nuevo (abrir); registrar lo que ya pasó o corregir un error no contacta a nadie. Abrir sigue bloqueado.

**Bloqueantes**

- **B-1. "Lo envié" de un chat ya abierto debe poder registrarse con la promoción pausada o finalizada.** Hoy, si alguien abre el chat, envía y la promoción se pausa (u otro usuario la pausa, o llega `endsAt` a medianoche) antes de tocar "Lo envié", el envío real nunca se registra: la métrica miente por debajo y el cliente no gasta cupo. Corrección:
  1. En `markRecipientSent` (`campaign-send.ts:268`), quitar la comprobación `canPrepareCampaign(promotion, now)`. Se mantienen: campaña PREPARED (`lockRecipient`) y estado OPENED (`canApply`). Abrir sigue exigiendo la promoción vigente.
  2. En `recipient-list.tsx:224`, el botón "Lo envié" usa `canCorrect` en vez de `canOperate` ("Abrir de nuevo" sigue con `canOperate`).
  3. Copy de `send.banner.PAUSED`: "La promoción está pausada. Reanúdala para seguir abriendo WhatsApp. Puedes confirmar o saltar los chats que ya abriste." y de `banner.ENDED`: "La promoción finalizó: ya no se pueden abrir chats. Puedes confirmar o saltar los que ya abriste."
  4. Prueba: ajustar "PRO-RN-03 / INC-08 N-6" para que, en pausa y con la promoción finalizada, "Lo envié" de un OPENED **funcione** y abrir un PENDING siga dando PRECONDITION.
  5. Actualizo PRO-RN-03: "Pausar o finalizar una promoción bloquea que se **abran** más chats en sus campañas preparadas. Lo ya abierto se puede confirmar o saltar."
- **B-2. La frecuencia debe contar también los chats abiertos sin confirmar.** El texto que acepta el cliente promete "como máximo 2 mensajes al mes", y en el modo manual "abrir" es la mejor señal de que hubo un mensaje. Contar solo lo confirmado deja dos huecos: el olvido de "Lo envié" (muy común en el mostrador) y el mismo cliente abierto en dos campañas antes de confirmar en ninguna. Ante la duda, el sistema protege al cliente. Corrección:
  1. En `campaignSendHistory.sendsByPhone` (`segments.ts`), contar las filas con `status IN ('MARKED_SENT', 'OPENED')`, con fecha `COALESCE(marked_sent_at, opened_at)` y el mismo filtro `> since` sobre esa fecha. SKIPPED (el dueño dijo que no lo envió) y EXCLUDED no cuentan.
  2. En `recheckTx`, no contar la fila del propio destinatario (por ejemplo, un parámetro `excludeRecipientId` hasta `sendsByPhone`), para que "Abrir de nuevo" no lo excluya a sí mismo.
  3. Pruebas de integración: (a) un OPENED sin confirmar hace 2 días en la campaña A deja al cliente fuera por "límite de frecuencia" al preparar la B y al abrirlo en la B; (b) "Abrir de nuevo" del mismo destinatario sigue funcionando; (c) abrir y saltar no cuenta; (d) cambiar "una marca deshecha no cuenta como envío" por "una marca deshecha vuelve a OPENED y sigue contando; saltar no cuenta".
  4. Copy de `segments.frequencyNote`: "… Cuentan los que marcaste como enviados y los chats que abriste sin confirmar."
  5. Actualizo PRO-RN-25: "Cuenta lo `MARKED_SENT` y lo `OPENED` sin confirmar (manual) o lo `sent` (API)."
- **B-3. La instrucción para los que quedan fuera por el tope no funciona.** Como se eligen los 100 más recientes y la frecuencia solo cuenta lo abierto o confirmado, preparar "otra campaña" enseguida vuelve a elegir **a los mismos 100**. Corrección de copy (sin cambio de lógica):
  - `send.prepareConfirmCap`: "Solo se preparan {max} por campaña: quedarán fuera {n}. Cuando termines esta, prepara otra con el mismo segmento: quienes ya recibieron el mensaje quedarán fuera por el límite de frecuencia."
  - `send.preparedLeftOut`: "Envío preparado: {n} destinatarios. Quedaron fuera {fuera} por el tope de {max}: cuando termines esta campaña, prepara otra con el mismo segmento."
  - Con B-2, "termines" incluye a los abiertos sin confirmar. La mejora real queda en P1 (fallo 3).

**No bloqueantes**

- **N-1. Insignia "Lo enviaste".** Es una afirmación que el sistema no puede verificar. Usar "Marcado como enviado" (`send.status.MARKED_SENT`), que coincide con la métrica y con PRO-RN-19.
- **N-2. Botón de respaldo y OPENED.** §2.6 pedía OPENED solo al hacer clic en el respaldo. Hoy queda OPENED al tocar "Abrir WhatsApp", aunque el navegador haya bloqueado la pestaña. Se acepta: el toque fue la intención y "Saltar" corrige. Con B-2 cuenta para la frecuencia, que es lo conservador. Actualizo el caso en §2.6 en la próxima versión del documento.
- **N-3. E2E de §2.7, punto 7** (registro con consentimiento → campaña → abrir → "Lo envié" → métricas). Es requisito del MVP del módulo 2, y lo exijo antes del lanzamiento, no para este PR. Además, hay que **probar a mano en teléfonos reales** (iPhone Safari, Android Chrome, la app instalada como PWA, WhatsApp y WhatsApp Business): la técnica "abrir `about:blank` y luego redirigir a wa.me" no está verificada en iOS. Nada de esto se puede dar por funcionando sin probarlo.
- **N-4. Orden de la lista.** Hoy es por `id` (UUID, que en la práctica es aleatorio). Ordenar por el mismo criterio de la preparación (perfil más reciente primero) o por nombre, para que dos personas que se reparten la lista hablen de lo mismo.
- **N-5. Cerrar con chats abiertos.** Si hay OPENED, `closeDescription` debe avisar: "Tienes {n} chats abiertos sin confirmar: cuentan para el límite de frecuencia aunque no los confirmes."
- **N-6. PRO-RN-25 "configurable solo hacia abajo".** Sigue sin implementar: queda fijo (2 en 30, 7 días) en el MVP y la configuración pasa a P1. Actualizo la regla en la próxima versión.
- **N-7. Texto del consentimiento.** `es.ts:342` dice "promociones **y novedades**", y la propuesta v2 (revisión de INC-07) decía solo "promociones". Llevarlo a la revisión legal (D11): si se quita, hay que publicarlo como una versión nueva del texto.

**Módulo 2, MVP (P0): ¿completo desde el producto?**

**Sí en funcionalidad, cuando se corrijan B-1 a B-3.** Con INC-07 a INC-11 están los 7 puntos de §2.7: consentimiento, promociones, segmentos, compositor, envío asistido con frecuencia y deduplicación, y métricas honestas. Falta el E2E del punto 7 (N-3).

**Antes de lanzarlo a clientes reales** (no basta con que el código esté integrado):
1. **Revisión legal (D11)**, Ley 8968 y PRODHAB. Incluye: actualizar `/legal/privacidad` (finalidad de marketing por WhatsApp, el negocio como responsable y SelloClub como encargado, derechos ARCO, conservación del número en la lista de supresión y el borrado al anonimizar, fallo 1); validar el texto del consentimiento (N-7); confirmar si los negocios deben inscribir su base; y un contrato o anexo de encargado para los negocios. Esto no es asesoría legal: lo decide un abogado.
2. **D4 confirmado:** los clientes legados con `marketingOptIn` no son contactables por WhatsApp hasta que acepten con la casilla nueva.
3. **E2E y prueba en dispositivos reales** (N-3), con `npm test`, `lint`, `typecheck` y el E2E en verde en la CI.
4. **Aviso al dueño sobre su número.** Una línea en la primera preparación: el envío sale de su WhatsApp, y los envíos masivos a quien no lo espera provocan reportes y bloqueos de WhatsApp. El tope de 100 y la frecuencia ayudan, pero no lo garantizan. Revisar también las políticas de WhatsApp Business sobre mensajes de marketing.
5. **Piloto** con 1 o 2 barberías y pocas campañas antes de abrirlo a todos, para validar el recorrido en el celular y que los clientes registran la baja (BAJA → panel).

## Revisión PO de INC-13 "Recordatorio de cita por wa.me" (CIT-18)

Fecha: 2026-12-15 · Rama `feature/recordatorio-cita` (cambios sin commit) · Revisado con `git status`, `git diff` y los archivos nuevos (`barbershop/reminder.ts`, `reminder-service.ts`, migración `20261225000000_appointment_reminder`, `agenda/[appointmentId]/page.tsx` y `reminder-button.tsx`, `agenda/actions.ts`, `es.ts`, `audit-table.tsx`, `tests/unit/barbershop-reminder.test.ts`, `tests/integration/appointment-reminder.test.ts`) contra CIT-18, la fila INC-13 del backlog, N-8, D4, D5, D11, PRO-RN-23 y 29, mis revisiones de INC-07 e INC-11 y las "Notas de INC-13" del DEV. No ejecuté las pruebas ni probé en un navegador o un teléfono: me apoyo en la lectura del código y de las pruebas. Esto no es asesoría legal.

**Veredicto: APROBADO CON CAMBIOS (2 bloqueantes pequeños).** Es lo que pedí: un mensaje de servicio con texto fijo, sin texto libre ni promociones, que no toca consentimiento, campañas ni frecuencia, con revalidación bajo bloqueo, historial y auditoría sin teléfono ni texto, y el mismo patrón de apertura y aviso nocturno que INC-11. Los bloqueantes no son de seguridad: el primero evita que la ficha diga "recordatorio abierto" cuando el cliente recibió una hora que ya no vale (justo lo contrario de reducir ausencias), y el segundo corrige un texto que hoy promete menos de lo que hace la lista "no contactar". Con B-1 y B-2 corregidos y probados (más `npm test`, `lint` y `typecheck` en verde), se puede abrir el PR sin otra revisión del PO.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| CIT-18: abrir un recordatorio por wa.me desde la cita | ✔ | Tarjeta "Recordatorio por WhatsApp" en la ficha, con destino, origen del número, vista previa del texto exacto y botón. `openAppointmentReminder` revalida con la cita `FOR UPDATE` y devuelve el enlace de `waMeUrl`. Probado. |
| Plantilla fija, sin texto libre | ✔ | `es.agenda.reminder.template`; los valores salen de la base y pasan por `cleanValue` (una línea), con reemplazo en una sola pasada ("$&" y "{negocio}" quedan literales, probado). No hay campo de texto en la UI ni en la acción. |
| Sin contenido promocional ni pie de baja | ✔ (ver N-1) | El texto solo describe la cita. Probado que no lleva el pie de campañas. El nombre del servicio lo escribe el dueño en su catálogo y se copia tal cual (la prueba usa "Corte ¡50% OFF!"): ver N-1. |
| Trato de "tú" | ✔ | "te recordamos tu cita", "Si no puedes venir, avísanos…", y los textos del panel también ("Revisa el mensaje y envíalo desde ahí"). Sin "Hola cliente" cuando no hay nombre. |
| Fecha y hora en la zona del negocio | ✔ | `reminderWhen` con `utcToZoned`; probado con una hora que en UTC cae en otro día. |
| No cuenta como marketing ni para la frecuencia | ✔ | No crea campañas ni destinatarios; `sendsByPhone` sigue vacío para ese número (probado). Tampoco exige el consentimiento de WhatsApp (ver fallo de privacidad 1). |
| N-8: el teléfono del invitado no entra en segmentos ni campañas | ✔ | El servicio solo lee `guest_phone`; no lo copia a perfiles, consentimientos ni destinatarios. Prueba explícita: el alcance de "Todos" y los contactables no cambian y el número no aparece en perfiles, consentimientos, destinatarios ni historial de envíos. |
| D4 y D5 | ✔ (no aplica) | El recordatorio no usa `marketingOptIn` ni crea consentimientos, así que no puede "lavar" un legado (D4) ni registrar un consentimiento verbal (D5). |
| PRO-RN-23: "no contactar" | ✔ / ⚠ (B-2) | Bloquea con explicación, revalidado al abrir (probado). Pero el texto de la lista dice "no se les enviarán **promociones**", y ahora también bloquea recordatorios. |
| PRO-RN-29: aviso nocturno | ✔ | Mismo diálogo que INC-11 ("Abrir de todos modos" abre dentro del toque, "Esperar", "No volver a avisarme en esta sesión") con clave propia; usa `isQuietHours` con la zona del negocio. No bloquea. |
| Elegibilidad | ✔ | Solo PENDING o CONFIRMED con inicio futuro; anonimizado, sin teléfono o inválido → bloqueado con motivo; fijo → se permite con aviso. Probado. |
| Historial y estado "ya se envió" | ⚠ (B-1) | Cada apertura agrega `REMINDER_OPENED` (solo inserción) y la ficha muestra "Recordatorio abierto el … por …". Si después se **reprograma** la cita o se **cambia el cliente**, la ficha sigue mostrando ese recordatorio como si valiera. |
| Datos personales mínimos | ✔ | Evento `{ source }` y auditoría `{ source, repeat }`, sin teléfono ni texto (probado). Etiqueta en `ACTION_LABELS`. El número completo se ve solo en la ficha de la cita, que ya lo mostraba a quien tiene `appointment:manage`. |
| Permisos e IDOR | ✔ | `appointment:manage` (OWNER, MANAGER, EMPLOYEE); super admin → FORBIDDEN; otro negocio → NOT_FOUND; módulo apagado → NOT_FOUND. Probado. |
| UI móvil primero, objetivos de 44 px | ✔ | Botón `lg` (48 px) a todo el ancho en el celular, `touch-action: manipulation`, respaldo `lg`, casilla `size-5` dentro de una etiqueta `min-h-11`, botones del diálogo `lg` apilados en el celular, texto con `whitespace-pre-line break-words`. |
| Abrir no es enviar | ✔ | "Recordatorio abierto", "Se abrió WhatsApp. Revisa el mensaje y envíalo desde ahí." Ninguna etiqueta afirma que se envió o se leyó. |
| Pruebas | ✔ unitarias e integración · ✘ dispositivos reales | Cobertura completa de las reglas. Falta la prueba en teléfonos reales (N-3). |

**Privacidad (Ley 8968): ¿son razonables los valores por defecto?**

Esto no es asesoría legal: es mi criterio de producto, y lo marco para la revisión legal (D11).

1. **El recordatorio no exige el consentimiento de marketing.** ✔ **Razonable.** El teléfono se dio para gestionar la cita, y recordarla es esa misma finalidad (no es un tratamiento nuevo ni publicidad). Lo que lo mantiene de este lado de la línea es lo que el DEV hizo: texto fijo sin promociones, sin texto libre, sin pie de baja y sin contar como campaña. Si algún día se agrega texto libre o una "oferta" al recordatorio, deja de ser de servicio y necesita el consentimiento de WhatsApp (PRO-RN-20). **Para D11:** la política de privacidad y el aviso al reservar deben decir que el teléfono se usa para avisos sobre la cita por WhatsApp o llamada.
2. **El teléfono del invitado se usa solo para el recordatorio de esa misma cita.** ✔ **Razonable**, por la misma finalidad, y siempre que siga sin salir de la cita (N-8, probado). **Para D11:** (a) cuando el personal agenda a un invitado por teléfono o en el mostrador, debería decirle para qué se usa el número (una línea de ayuda en el formulario, P1); (b) definir cuánto tiempo se conserva `guest_phone` después de la cita (hoy no hay plazo).
3. **"No contactar" bloquea también los recordatorios.** ✔ **Razonable y conservador.** La lista es el registro de oposición del negocio: quien pidió que no le escriban no debería recibir mensajes por esta vía, aunque sean de servicio. El negocio todavía puede llamar o avisar en persona. **Para D11:** confirmar si la oposición a marketing (retirar el consentimiento) debe distinguirse de la oposición a todo contacto. Hoy son dos herramientas distintas y está bien así: retirar el consentimiento no bloquea el recordatorio; "no contactar" sí.

**Fallos sobre las preguntas del desarrollador**

- **(a) ¿Limitar a una ventana (por ejemplo, 48 h antes)?** **No en el MVP.** Mandar el recordatorio justo al agendar también sirve (es una confirmación), y la finalidad es la misma. El bloqueo desde el inicio de la cita es suficiente. Ver N-4 para una ayuda de copy.
- **(b) ¿"No contactar" bloquea o solo avisa?** **Bloquea** (decisión del DEV, confirmada arriba). Con el texto de la lista corregido (B-2).
- **(c) ¿Fijos?** **Se permiten con aviso**, igual que `phone.ts` y que INC-07: no se bloquea por tipo hasta verificar los rangos con SUTEL. Si el cliente no tiene WhatsApp, wa.me lo dice y no se envía nada.
- **(d) ¿Dirección y teléfono del negocio por defecto?** **Sí.** Son datos públicos del negocio, no del cliente, y ayudan a que llegue. Se omiten si están vacíos (probado) y la dirección se corta a 200 caracteres.
- **(e) ¿Atajo en la lista del día?** **No en este incremento.** La ficha está a un toque y así siempre se ve la vista previa antes de abrir. P1: un ícono en la fila de la cita que lleve a la tarjeta del recordatorio (no que abra WhatsApp directo).
- **(f) ¿Marcar como desactualizado el recordatorio si la cita se canceló o se reprogramó?** **Sí, para reprogramar y cambio de cliente (B-1).** Para cancelar no hace falta: la tarjeta ya dice que la cita no está activa, y el historial muestra el orden (ver N-5).

**Bloqueantes**

- **B-1. Un recordatorio anterior a una reprogramación o a un cambio de cliente no debe mostrarse como vigente.** Hoy, si se abre el recordatorio para las 10:00 y luego la cita pasa a las 15:00, la ficha dice "Recordatorio abierto el …" y el botón "Enviar recordatorio otra vez", y quien atiende puede pensar que el cliente ya sabe la hora nueva. Es la causa de ausencia que CIT-18 quiere evitar. Corrección:
  1. En `getAppointmentReminder` (`reminder-service.ts`), además del último `REMINDER_OPENED`, buscar el último evento `RESCHEDULED` o `UPDATED` con `data.customerChanged = true` de la cita. Si es **posterior** al último recordatorio (`createdAt` mayor), devolver `lastOpenedStale: "RESCHEDULED" | "CUSTOMER_CHANGED" | null`.
  2. En `page.tsx`, si `lastOpenedStale`, mostrar debajo de "Recordatorio abierto el …" un `Alert tone="warning"` con `es.agenda.reminder.stale.RESCHEDULED`: "La cita se reprogramó después de este recordatorio: el cliente tiene la hora anterior. Envía uno nuevo." o `stale.CUSTOMER_CHANGED`: "La cita cambió de cliente después de este recordatorio. Envía uno al cliente actual."
  3. Con `lastOpenedStale`, `ReminderButton` recibe `opened={false}` (dice "Enviar recordatorio por WhatsApp", no "otra vez").
  4. Prueba de integración: abrir → reprogramar → la vista previa da `lastOpenedStale: "RESCHEDULED"`; abrir de nuevo → `null`; abrir → cambiar el cliente → `"CUSTOMER_CHANGED"`; cambiar solo las notas no lo marca.
- **B-2. El texto de "no contactar" debe decir que también bloquea los recordatorios.** Hoy `es.exclusions.description` dice "Números a los que no se les enviarán promociones…". El dueño que agrega un número debe saber que tampoco podrá enviarle recordatorios de citas. Corrección de copy (sin cambio de lógica):
  - `exclusions.description`: "Números a los que no se les enviarán promociones ni recordatorios de citas por WhatsApp, aunque hayan aceptado. Se mantiene aunque el cliente se registre de nuevo."
  - Si la prueba de INC-09 compara ese texto, ajustarla.

**No bloqueantes**

- **N-1. Nombre del servicio con texto promocional.** El dueño puede llamar a un servicio "Corte ¡50% OFF!" y eso sale en el recordatorio. No se puede impedir sin moderar el catálogo, y es su texto, no texto libre por mensaje. Se acepta. P1: una ayuda en el formulario de servicios ("Este nombre aparece en los recordatorios: no incluyas promociones").
- **N-2. Copy de `problems.INVALID_PHONE`.** "Corrígelo en la ficha del cliente" no sirve para un invitado, que no tiene ficha. Usar: "El teléfono no es válido para WhatsApp. Corrígelo en la ficha del cliente o en los datos de la cita."
- **N-3. Prueba en teléfonos reales.** La técnica "abrir `about:blank` y luego ir a wa.me" sigue sin verificar en iPhone Safari, Android Chrome y la PWA (INC-11 N-3). Hay que probarla antes de lanzar; nada de esto se da por funcionando sin probarlo.
- **N-4. Ayuda sobre el momento.** Opcional: en la descripción de la tarjeta, "Funciona mejor el día antes de la cita."
- **N-5. Cita cancelada con recordatorio enviado.** La tarjeta muestra "Solo se envía recordatorio de citas pendientes o confirmadas." y el historial lo ordena. P1 (fuera de CIT-18): un aviso de cancelación por wa.me con texto fijo.
- **N-6. Texto del backlog.** Corrijo la fila INC-13 en la próxima versión: "reutiliza E.164 y la lista 'no contactar'; **no** exige el consentimiento de marketing". "Reutiliza el consentimiento" se podía leer como que lo exigía.
- **N-7. Aperturas repetidas sin límite.** Se acepta: cada una queda en el historial y en la auditoría (`repeat: true`) y la ficha muestra la última. Si el piloto muestra abuso, P1: confirmar al repetir en menos de 12 h.

**Para la revisión legal (D11), además de lo de INC-07 e INC-11:** uso del teléfono para avisos de la cita (finalidad), aviso al invitado agendado por el personal, plazo de conservación de `guest_phone`, y el alcance de "no contactar" frente al retiro del consentimiento de marketing.

---

## Revisión PO de INC-12 "Vista de semana y filtro de varios barberos"

Fecha: 2026-12-15 · Rama `feature/agenda-semanal` (sin commit) · Revisado con `git diff` y los archivos nuevos (`agenda-week.ts`, `week-view.tsx`, `agenda-filter.tsx`, `status-tone.ts`), contra CIT-05, la línea "vista de semana (P1)" de 1.1, CIT-RN-25 y el comportamiento de la vista de día aprobado en INC-03. No ejecuté las pruebas ni abrí la página en un navegador: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES, condicionado a 1 corrección bloqueante pequeña (B-1).** La base es correcta: semana de lunes a domingo en la zona del negocio, agrupación por día local con pruebas de bordes (23:30 en UTC−6, 00:30 en UTC+9, cruce de año), una sola consulta por rango, barberos de otro negocio ignorados sin fuga de datos y los enlaces viejos `?barbero=<id>` siguen funcionando.

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| Semana con el lunes primero, en la zona del negocio | ✔ Cumple | `weekStartOf`/`localWeekBounds`: [lunes 00:00, lunes siguiente 00:00) locales convertidos a UTC. `fecha` puede ser cualquier día y se normaliza al lunes. Pruebas en Costa Rica, Tokio y cruce de año. |
| Agrupación por día local | ✔ Cumple | `groupByLocalDay` usa `starts_at` en la zona del negocio; los 7 días aparecen aunque estén vacíos ("Sin citas"). Prueba de integración con cita nocturna. |
| Conteo por día | ✔ Cumple | Cuenta todo menos CANCELLED (CIT-RN-25, igual que el dashboard). |
| Días libres y "Nadie atiende" | ⚠ Ver B-1 | `professionalDayOff` es correcto: sin turno → NO_SHIFT; días libres que cubren todos los turnos (también contiguos) → TIME_OFF; un bloqueo parcial no cuenta. Pero el cálculo incluye a los barberos **inactivos**. |
| Barberos inactivos | ⚠ Ver B-1 | La regla de INC-03 se respeta en el filtro y en la lista: el inactivo aparece solo si tiene citas en el rango, marcado "(inactivo)". Falla solo su efecto sobre "Libre" y "Nadie atiende". |
| Barbero de otro negocio en la URL | ✔ Cumple | `professionalFilterTx` filtra por `businessId` dentro de `withTenant` (RLS): el id ajeno se descarta, no aparece en las opciones y, si no queda ninguno, se ve a todos. Probado (mixto y solo ajenos). Mejor que antes, cuando un id ajeno dejaba la agenda vacía. |
| Permisos | ✔ Cumple | `appointment:read`, igual que el día. El EMPLOYEE lee; el dueño de otro negocio recibe NOT_FOUND. Probado. |
| Vista de día sin regresión | ✔ Cumple | Sin `vista` sigue siendo el día. `?barbero=<id>` único se suma a `professionalIds` (probado). Lo inválido se descarta en la página (`readProfessionalFilter`) y no rompe. Las acciones de las citas siguen solo en el día. |
| Filtro de varios barberos | ✔ Cumple | Formulario GET con casillas, sin JS, URL compartible, "Todos" quita el filtro y el cambio Día/Semana conserva fecha y barberos. Máximo 20, sin repetir, Zod en el servicio. "Nueva cita", "Llegada sin cita" e "Indicadores" reciben el barbero solo si hay exactamente uno: correcto. |
| Celular primero | ✔ Cumple | Lista vertical por día en el celular con el nombre largo del día; rejilla de 7 columnas desde `md`. Ver N-2 sobre el ancho de `md`. |
| Objetivos táctiles de 44 px | ✔ Cumple | `min-h-11`/`size-11` en flechas, "Esta semana"/"Hoy", Día/Semana, chips del filtro, botón "Ver", cabecera de cada día y cada cita. Las flechas del día también pasaron de `sm` a 44 px (mejora). |
| Estado como texto | ✔ Cumple | Insignia con el texto del estado (`STATUS_TONE` ahora compartido); "Hoy" es insignia más borde, no solo color; canceladas atenuadas y tachadas, además de la insignia "Cancelada". |
| Copy en "tú" | ✔ Cumple | "Elige como máximo…", "Ver el día", "Nadie atiende", "Libre: …". Sin voseo. |
| Sin colores ni fuentes nuevas | ✔ Cumple | Solo tokens existentes (`primary`, `ink-soft`, `muted`, tonos de `Badge`). Sin dependencias nuevas ni migración. |
| Privacidad en la vista compacta | ✔ Cumple | Solo el primer nombre del cliente; un perfil anonimizado sale como "Cliente eliminado"; sin teléfono. |

**Fallos sobre las preguntas del desarrollador**
1. **¿Mostrar las canceladas en la semana?** ✔ **Sí, como está:** listadas, atenuadas, con la hora tachada y la insignia "Cancelada", y **sin contar**. Es coherente con la vista de día y le dice a la recepción que ese horario se liberó. No agregar un interruptor "ocultar canceladas" por ahora; si en el uso real la lista del celular se llena de canceladas, se reevalúa (P2).
2. **¿Recordar el último filtro por usuario?** ✘ **No en INC-12: solo la URL.** En la recepción el celular o la tableta suelen ser compartidos, y un filtro recordado y olvidado hace pensar que "no hay citas". La URL ya se puede guardar como favorito o compartir. El caso real (el barbero que solo quiere ver lo suyo) se resuelve con CIT-16 "Mis citas", que usará el `userId` del barbero como filtro por defecto; ahí se decide la persistencia.

**Bloqueantes**
- **B-1. Los barberos inactivos cuentan para "Libre" y "Nadie atiende".** En `getAgendaWeek`, `schedule` se arma con todos los `professionals` mostrados, incluidos los inactivos que aparecen por tener citas en la semana. Consecuencias: (a) un inactivo que conserva sus turnos cuenta como "atiende", así que un día en que ningún barbero activo trabaja **no** muestra "Nadie atiende"; (b) un inactivo sin turno aparece todos los días en "Libre: …", lo que es ruido y da a entender que sigue en el equipo.

  **Corrección:**
  - Calcular `off` y `closed` solo con los barberos **activos** mostrados: `const attending = schedule.filter((p) => p.active)`, usar `attending` en el `map` de `off` y `closed: attending.length > 0 && off.length === attending.length`.
  - Si los mostrados son todos inactivos (filtro explícito a uno inactivo), `closed` queda en `false` y no se lista "Libre": se ven solo sus citas.
  - Prueba de integración: con un barbero inactivo con turno el domingo y una cita esa semana, y los activos sin turno el domingo, el domingo debe dar `closed: true` y `off` no debe contener al inactivo.

**No bloqueantes**
- **N-1. "Nadie atiende" junto a citas.** Un día marcado "Nadie atiende" puede tener citas (una llegada sin cita, o de un barbero con un día libre agregado después de agendar). Es información útil, no un error, pero conviene que esas citas no pasen desapercibidas: cuando `closed` y hay citas no canceladas, mostrar "Nadie atiende · revisa {n} citas" o similar. Puede ir en un incremento posterior.
- **N-2. Rejilla de 7 columnas desde `md` (768 px).** En una tableta vertical cada columna queda en unos 95 px y las tarjetas se parten en muchas líneas. Sugerencia: pasar la rejilla a `lg` y dejar la lista vertical hasta entonces. Validarlo en un navegador antes del merge si es posible.
- **N-3. Accesibilidad de la cabecera del día.** El `aria-label` del enlace ("Ver el día: lunes 14 de diciembre, 2 citas") reemplaza el texto visible y deja fuera la insignia "Hoy"; y `aria-current="date"` está en el `<li>`, no en el enlace. Agregar "Hoy" al `aria-label` cuando corresponda o mover `aria-current` al enlace.
- **N-4. Navegador.** Como en INC-03, nadie abrió la vista en un celular real. Antes de dar por cerrada CIT-05 P1, una prueba manual de 5 minutos: celular de 360 px, semana con 8 barberos en el filtro y un día con 10 citas.

---

## Revisión PO de INC-14 "Mis citas" (CIT-16) y vincular una visita sin registro a un cliente (CIT-17)

Fecha: 2026-12-15 · Rama `feature/mis-citas` (sin commit) · Revisado con `git status`, `git diff` y los archivos nuevos (`links.ts`, la migración `20261226000000_professional_membership`, `tests/unit/barbershop-links.test.ts`, `tests/integration/barbershop-links.test.ts`), contra 1.1 y el modelo de datos (`Barber.userId?`), CIT-16, CIT-17, CIT-RN-17, el caso borde "barbero vinculado a un usuario revocado", D1, D2, el B-1 de INC-05 (un sello por cita y solo el día local de la cita) y mis revisiones de INC-12 e INC-13. No ejecuté las pruebas ni abrí la página en un navegador: me apoyo en la lectura del código y de las pruebas.

**Veredicto: APROBADO CON OBSERVACIONES. No hay bloqueos.** El vínculo está bien resuelto en la BD (FK compuesta al mismo negocio, único parcial, trigger al revocar y `SET NULL` al borrar), "Mis citas" es solo un filtro, y vincular una visita nunca da un sello: el único camino al sello sigue siendo "Dar sello" con la clave `appt_<id>`, el día local de la visita. La decisión 1 queda cerrada (ver fallo 1).

| Criterio | Estado | Evidencia y comentario |
|---|---|---|
| D2 y modelo: barbero como recurso con vínculo opcional | ✔ Cumple | `professionals.membership_id` anulable en lugar de `userId?`. **Desviación aprobada:** la membresía es lo que pertenece al negocio y lo que se revoca; el usuario es global. Actualizo la lectura de 1.1 y del modelo: "`userId?`" = "membresía del mismo negocio". |
| Sin vínculo entre negocios | ✔ Cumple | FK compuesta `(membership_id, business_id)` → `business_memberships(id, business_id)`; RLS forzada en ambas tablas; el servicio responde NOT_FOUND para la membresía de otro negocio. Probado también saltándose el servicio (la BD lo rechaza). |
| Como mucho un barbero por persona y negocio | ✔ Cumple | Índice único parcial `professionals_membership_unique` y CONFLICT en el servicio, con mensaje en el campo. |
| Revocar rompe el vínculo (caso borde de 1.6) | ✔ Cumple | Trigger `AFTER UPDATE OF status` (cualquier camino: equipo, plataforma o SQL) y `ON DELETE SET NULL ("membership_id")` al borrar la membresía o el usuario. El barbero sigue existiendo. `FOR SHARE` al vincular evita la carrera con una revocación. Auditoría `staff.revoked` con `unlinkedProfessionalId`. Probado. |
| Solo se vincula a una membresía activa | ✔ Cumple | `professionalLinkProblem` → INACTIVE; el selector lista solo miembros activos y solo a quien tiene `schedule:manage`. |
| "Mis citas" es un filtro, no un permiso | ✔ Cumple | `myAgendaFilterTx` solo cambia los barberos pedidos; "Todos" (`barbero=todos`) y cualquier barbero siguen disponibles; los permisos (`appointment:read`) no cambian. Probado en día y semana. El texto de ayuda lo dice ("No cambia sus permisos"). |
| Persistencia del filtro | ✔ Cumple | Solo la URL, como fallé en INC-12 (pregunta 2). El valor por defecto cubre al barbero; el equipo compartido de recepción sin vínculo sigue viendo a todos. |
| Barbero inactivo | ✔ Cumple | Sin atajo ni apertura por defecto (coherente con el B-1 de INC-12). |
| "Mis citas de hoy" en el inicio | ✔ Cumple | Botón con el conteo (sin canceladas, CIT-RN-25) que abre la agenda filtrada. Probado. |
| CIT-17: vincular una visita sin registro | ✔ Cumple | Solo COMPLETED, sin asistencia anulada, sin perfil y dentro de 30 días; cita bloqueada `FOR UPDATE`; perfil anonimizado u otro negocio → NOT_FOUND; doble toque al mismo cliente = sin cambios; otro cliente → PRECONDITION_FAILED. Permisos `appointment:manage` + `customer:read` (la recepción, como pide CIT-17). |
| Vincular nunca sella | ✔ Cumple | Ni en OFFER ni en AUTO. GUEST → NONE, y "Dar sello" aparece solo si es el día local de la visita y el modo no es OFF (`canOfferStamp` con `isStampDay`). Otro día: ni se ofrece ni se acepta (PRECONDITION_FAILED). Probado. |
| "Dar sello" el mismo día: como mucho un sello | ✔ Cumple | Mismo `stampAppointment` → `addStampTx` con la clave `appt_<id>`: idempotente, límite diario, libro mayor y outbox de wallets en la misma transacción, como en INC-05. |
| Minimización de datos del invitado | ✔ Cumple | `guest_name` y `guest_phone` → NULL al vincular. Los eventos y la auditoría de la cita no guardaban esos datos (revisé `recordEvent` y `audit` del módulo). Ver N-3 sobre las notas. |
| La UI avisa que no se puede deshacer | ⚠ Cumple a medias | El aviso existe ("… No se puede deshacer."), pero es texto gris pequeño bajo el buscador. Ver N-1. |
| La visita cuenta en ficha, segmentos e indicadores | ✔ Cumple | `customer_visits` y `customer_visit_days` leen el perfil de la cita: `customerDays` +1, `anonymous` −1, total igual. Probado. |
| Historial de la cita | ✔ Cumple | `UPDATED` con `linked: true` → "Vinculada a un cliente". Reusar `UPDATED` es correcto: el recordatorio abierto antes (INC-13) pasa a CUSTOMER_CHANGED. Probado. |
| Auditoría sin datos personales | ✔ Cumple | `professional.linked/unlinked` con ids; `appointment.customer_linked` con `{ isWalkIn, guestPhoneCleared }`. Etiquetas en `audit-table.tsx`. Probado. Ver N-2. |
| Celular primero y 44 px | ✔ Cumple | Chip "Mis citas" `min-h-11`, resultados del buscador pasan a `min-h-11` (mejora), "Vincular visita" `min-h-11`, botones del inicio `min-h-11` en el celular (`sm:min-h-8` en escritorio). |
| Copy en "tú" | ✔ Cumple | "vincúlalo", "anotaste", "puedes darlo ahora", "Viendo solo tus citas". Sin voseo. |
| Pruebas | ✔ Cumple | Unitarias de las reglas puras y de integración de BD, permisos, aislamiento, sellos, ventana, métricas y recordatorio. No las ejecuté: el DEV debe adjuntar el resultado de `npm test`, `lint` y `typecheck` en el PR. |

**Fallos sobre las preguntas del desarrollador**
1. **Decisión 1 (el sello del invitado cuando se registra): ✔ Aprobada como la propone el DEV, y queda cerrada.** Regla final:
   - Vincular una visita a un cliente **nunca** da un sello, en ningún modo (tampoco AUTO).
   - El sello de esa visita se da **solo el mismo día local del negocio en que empezó la visita** y **solo con un toque explícito en "Dar sello"** (clave `appt_<id>`, límite diario y reglas del programa como siempre). Es el B-1 de INC-05 aplicado al invitado: un sello por visita y nunca fuera de su día.
   - Después de ese día no hay sello automático ni ofrecido. Si el negocio quiere compensar, el OWNER o MANAGER usa el **ajuste manual de sellos** (`stamp:adjust`, con motivo y auditado) desde la ficha del cliente.
   - Es el flujo de D1 (B): "muéstrale el QR en la silla", se registra, se vincula y se sella antes de que se vaya.
2. **Ventana de 30 días: ✔ Aprobada.** En una barbería el cliente vuelve cada 3 a 5 semanas, y lo más común es que el invitado se registre en su **segunda** visita: 30 días cubre ese caso; 7 días (mi CIT-RN-17 para el registro tardío) no. No choca con CIT-RN-17, que limita cuándo se **registra** una visita, no cuándo se le asigna el cliente. Corrección de texto (no bloquea): el comentario de `LINK_CUSTOMER_WINDOW_DAYS` y las notas del DEV dicen que "las métricas de meses cerrados no cambian", y no es cierto: vincular el 10 de enero una visita del 20 de diciembre cambia los indicadores y segmentos de diciembre (pasa de anónima a cliente; el total no cambia). Es aceptable, pero el comentario debe decirlo.
3. **OWNER o MANAGER que también cortan: ✔ abren en "Todos", como está.** Organizan el negocio, y abrir filtrado los haría pensar que "no hay citas". El atajo "Mis citas" está a un toque y "Mis citas de hoy" está en el inicio. Si en el uso real lo piden, se evalúa una preferencia por usuario en P2.
4. **¿Deshacer el vínculo? ✘ No, como está.** Deshacer exigiría guardar los datos del invitado que justamente borramos por minimización. Un vínculo equivocado se corrige así: anular la asistencia si sigue en su ventana (la visita deja de contar) y, si se dio el sello, el ajuste manual de sellos. Por eso el aviso de "no se puede deshacer" tiene que verse (N-1).
5. **Reactivar la membresía no restaura el vínculo: ✔ Aceptable y es lo correcto.** Una revocación es un corte deliberado; al volver, el OWNER o MANAGER vuelve a vincular en Barbería (un paso, auditado). Aplica igual a la reactivación por invitación (`auth/service.ts`), que tampoco lo restaura.

**Bloqueantes**
- Ninguno.

**No bloqueantes**
- **N-1. El aviso de "no se puede deshacer" debe verse.** Pasar `lk.hint` a un `Alert tone="warning"` (o al menos texto normal, no `text-muted-foreground`) justo encima de "Vincular visita", y que el botón muestre el nombre elegido: "Vincular visita a {nombre}". Es la única defensa contra vincular al cliente equivocado. Recomiendo hacerlo antes del merge (es un cambio de copy y estilo).
- **N-2. Trazabilidad del vínculo en la auditoría.** Agregar `profileId` (es un id, no un dato personal) a la metadata de `appointment.customer_linked`. Hoy se recupera del registro de la cita, pero la auditoría debe bastar sola para revisar un posible abuso (vincular invitados del día a un perfil amigo para darle sellos). El límite de "solo el mismo día" y el límite diario ya acotan ese abuso.
- **N-3. Notas libres de la cita.** `notes` no se borra al vincular y puede contener el nombre o el teléfono del invitado escritos a mano. No hay que borrarlas (son operativas), pero conviene que el aviso de N-1 lo mencione: "Si anotaste datos del invitado en las notas, edítalas".
- **N-4. Encontrar la visita del invitado.** Para vincular, la recepción tiene que ir al día de la visita en la agenda y abrir la cita. Con la ventana de 30 días eso es incómodo. Para P2: una lista "Visitas sin cliente (últimos 30 días)" con buscador por nombre del invitado, o una sugerencia en el detalle cuando el teléfono del invitado coincide con el de un cliente registrado.
- **N-5. Comentario de la ventana.** Corregir el texto de `LINK_CUSTOMER_WINDOW_DAYS` y de las notas del DEV (fallo 2).
- **N-6. Navegador.** Como en INC-03 e INC-12: una prueba manual de 5 minutos en un celular de 360 px antes de cerrar CIT-16 y CIT-17 (agenda de un EMPLOYEE vinculado, "Todos" y vuelta; vincular una llegada sin cita de hoy y "Dar sello").

**Seguimiento de documentos**
- README: marcar la decisión 1 como resuelta (regla del fallo 1) y quitarla de "Pendiente".
- Este documento: el `userId?` de 1.1 y del modelo de `Barber` se lee como "membresía del mismo negocio" (aprobado arriba).
