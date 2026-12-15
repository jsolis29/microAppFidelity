# Módulos: Citas de barbería y Promociones por WhatsApp

Plan consolidado y registro de decisiones. Análisis detallado:

- Producto (Loyalty Product Owner): [PO-citas-promociones.md](PO-citas-promociones.md)
- Técnico (Loyalty Senior Developer): [DEV-citas-promociones.md](DEV-citas-promociones.md)

Rama: `feature/barberia-citas-promociones`. Cada incremento lleva sus propias pruebas. El PO lo
aprueba antes de darlo por terminado.

## Lo que ya existe y se reutiliza

- Categoría `BARBERSHOP` en `BusinessCategory`.
- Fidelización por **sellos** (no puntos): `addStamp` con bloqueo de tarjeta, clave de idempotencia,
  cooldown, límite diario y sincronización de wallets. Las citas otorgan sellos por esta misma vía, con la
  clave `appt_<id>`. No se crea un segundo sistema de puntos.
- `CustomerBusinessProfile.phone` (texto libre) y `marketingOptIn` (booleano sin fecha ni origen).
- RLS `FORCE`, `withTenant`, RBAC, auditoría y patrones de UI del panel.

## Backlog priorizado

| # | Prio | Incremento | Estado |
|---|---|---|---|
| INC-01 | P0 | Catálogo de barbería: activación del módulo, barberos, servicios y permisos | ✅ Hecho (PO: aprobado con observaciones) |
| INC-02 | P0 | Horarios semanales, días libres y cálculo de disponibilidad | ✅ Hecho (PO: aprobado con observaciones; A y B corregidos) |
| INC-03 | P0 | Agenda del día: crear, editar, reprogramar y cancelar, sin doble reserva (EXCLUDE + btree_gist) | ✅ Hecho (pendiente de revisión del PO) |
| INC-04 | P0 | Estados, transiciones y registro de asistencia (visita) | ✅ Hecho (pendiente de revisión del PO) |
| INC-05 | P0 | Sello al completar la cita (un toque, idempotente por cita) + visitas por día | ✅ Hecho (pendiente de PR y revisión del PO) |
| INC-06 | P0 | Dashboard de citas ("Hoy en la agenda" en el inicio + `/agenda/indicadores`) | ✅ Hecho (pendiente de PR y revisión del PO) |
| INC-07 | P0 | Consentimiento WhatsApp (historial, origen, retiro, E.164) | Aprobado (pendiente la revisión legal del texto) |
| INC-08 | P0 | Promociones: CRUD y ciclo de vida | Aprobado |
| INC-09 | P0 | Segmentos con conteo de contactables | Aprobado |
| INC-10 | P0 | Redacción del mensaje, variables y vista previa | Aprobado |
| INC-11 | P0 | Envío manual asistido (wa.me), límites de frecuencia y deduplicación | Aprobado (B-1 a B-3 corregidos; E2E en `tests/e2e/promociones.spec.ts`; falta prueba en teléfonos reales) |
| INC-12 | P1 | Agenda: vista de semana y filtro de varios barberos (extensión de CIT-05) | Aprobado (B-1 corregido) |
| INC-13 | P1 | Recordatorio de cita por wa.me (CIT-18; mensaje de servicio, texto fijo) | Aprobado (B-1 y B-2 corregidos) |
| INC-14 | P1 | "Mis citas" (barbero ↔ membresía, CIT-16) y vincular una visita sin registro a un cliente (CIT-17) | En revisión PO |
| INC-15+ | P1/P2 | Sello automático, uso de promociones, ocupación, cumpleaños, Cloud API, reserva online | Ver documento del PO, §3 |

## Decisiones tomadas

| Fecha | Decisión | Motivo |
|---|---|---|
| 2026-12-14 | Activación del módulo con `business_settings.appointments_enabled` anulable: `null` sigue la categoría (BARBERSHOP), y `true`/`false` lo fuerza. Solo el SUPER_ADMIN lo cambia. | Combina las propuestas del PO y del DEV sin migrar datos existentes |
| 2026-12-14 | Modelo `Professional` con la etiqueta "Barbero" en la interfaz | Sirve para otras categorías en el futuro |
| 2026-12-14 | Los barberos son un recurso de agenda, no usuarios con acceso | Las barberías pequeñas no dan cuenta a cada barbero |
| 2026-12-14 | Los barberos y servicios se desactivan, no se borran | Conserva el historial de citas |

## Decisiones aprobadas por el usuario (2026-12-14)

Detalle de las alternativas: PO §5 y DEV §9.

1. **Walk-ins sin correo:** nombre y teléfono del invitado en la cita, sin perfil. El sello llega cuando el
   cliente se registra. `Customer.email` sigue siendo obligatorio.
2. **Visitas:** vista derivada (citas COMPLETED ∪ sellos no ligados a una cita), sin tabla nueva, para no
   duplicar el libro mayor. Los walk-ins cuentan como citas con datos de invitado.
3. **Sello al completar:** configurable (OFF / OFFER / AUTO), con OFFER (un toque) por defecto. Clave
   `appt_<id>`. El negocio elige el programa que recibe los sellos de citas.
4. **`marketingOptIn` existente:** no cuenta como consentimiento para WhatsApp. Se migra como consentimiento
   general y se pide un consentimiento WhatsApp nuevo. Revisión legal (Ley 8968) antes de lanzar el módulo 2.
5. **Límites de envío:** se adoptan los conservadores del PO: 2 mensajes de marketing cada 30 días por
   número, al menos 7 días entre ellos, y un tope de 100 destinatarios por campaña manual. Son configurables
   más adelante.
6. **WhatsApp Cloud API:** si se hace, cada negocio conecta su propia cuenta y paga a Meta, con tokens
   cifrados con una clave de entorno. Es P2: no se implementa hasta haber demanda, verificar los costos
   vigentes para Costa Rica y registrar SelloClub como Tech Provider ante Meta.
7. **Otros:** OWNER y MANAGER envían campañas; EMPLOYEE ve toda la agenda; "No asistió" se puede marcar desde
   15 minutos después del inicio, sin penalización; citas en otras categorías solo si el SUPER_ADMIN lo activa.

## Riesgos principales

- La extensión `btree_gist` está verificada en el Postgres embebido; falta confirmarla en el proveedor de
  producción. Plan B: bloqueo por barbero.
- Zona horaria del negocio en la agenda y en los cortes diarios de los indicadores.
- Doble sello (en caja y por la cita): lo evita la clave idempotente por cita, pero la caja puede sellar por
  su cuenta.
- Bloqueo de la cuenta de WhatsApp del negocio por envíos manuales masivos: límites de frecuencia y tope por
  campaña.
- Base legal del consentimiento en Costa Rica: revisión legal antes de lanzar el módulo 2.

## Pendientes de la revisión del PO para INC-03 (resueltos en INC-03)

- Permiso `appointment:manage` que incluya al EMPLOYEE: el recepcionista agenda sin gestionar el catálogo.
- Nombres de barbero repetidos entre los activos: exigir que sean únicos o al menos avisar, para distinguirlos
  en la agenda.
- Aviso de "N citas futuras" al desactivar un barbero o servicio.
- Menores: el campo "Orden" es poco claro en el celular; el menú dice "Barbería" aunque el módulo se active en
  otra categoría; desactivar algo ya inactivo repite la auditoría.

## Pendientes de la revisión del PO de INC-02

Corregidos en INC-02: (A) turnos contiguos fusionados; (B) inicios alineados a la cuadrícula local de 15 min.

Para INC-03 (resueltos en INC-03):
- Avisar de las citas futuras afectadas al cambiar un horario, agregar un día libre o desactivar un barbero o
  servicio.
- Al crear o reprogramar, rechazar barbero o servicio inactivo y aplicar la ventana de 60 días.
- Barberos con nombre duplicado (viene de INC-01).

Más adelante: "Copiar a los demás días hábiles" en el editor de horario; cierre del negocio entero (feriados,
P1); un turno que termine a las 24:00 desde la pantalla.

## INC-03: resuelto y pendiente

Resuelto: `appointment:manage` para OWNER, MANAGER y EMPLOYEE; nombres de barbero únicos entre los activos (sin
distinguir mayúsculas; reactivar con choque da CONFLICT); avisos de "N citas próximas afectadas" (no bloquean) al
desactivar barbero o servicio, agregar día libre o cambiar horario, con enlace a la agenda; ventana de 60 días;
desactivar algo ya inactivo ya no repite la auditoría.

B-1 corregido: en el celular la barra inferior es Inicio, Agenda, Escanear, Clientes y "Más" (con barbería) o Inicio,
Clientes, Escanear, Programas y "Más"; "Más" abre el menú completo (todas las secciones). La agenda vacía enlaza a Barbería.

Pendiente: vista semanal; el menú sigue diciendo "Barbería".

## INC-04: resuelto y pendiente

Resuelto: completar (desde 30 min antes del inicio hasta el fin de ese día), "No asistió" (desde inicio + 15 min, sin
penalización), llegó tarde (de "No asistió" a atendida solo el mismo día), llegada sin cita, anular una asistencia dentro de
24 h (propietario o administrador), historial visible en la cita (N-3), pantalla desactualizada (N-5: CONFLICT "La cita
cambió"), horario atendido o con ausencia no se vuelve a reservar (N-6, en el servicio), visitas en la ficha del cliente,
cita rápida con fichas, "Ya confirmó" (marcada por defecto) y botón fijo al pie (N-1), teléfono del cliente registrado en la
cita y aviso de solo lectura arriba (N-7).

Pendiente: sello al completar (INC-05, el gancho `afterAttendanceRecorded` ya existe); llegada sin cita con hora pasada
(hasta 7 días, CIT-RN-17); "último servicio usado primero" en las fichas; repartir "Cualquiera" (N-2); fuera de horario con
confirmación (N-4).

## INC-05: resuelto y pendiente

Resuelto: sello al completar (OFF / OFFER / AUTO, OFFER por defecto) con la clave `appt_<id>` sobre el mismo `addStamp`
(refactor `addStampTx`), programa de citas elegible y emisión automática de tarjeta opcional, negaciones guardadas en la cita y
reintento con "Dar sello", outbox de wallets en la misma transacción; condiciones del PO de INC-04: visitas por día
(`customer_visit_days`, citas por `starts_at`), motivo obligatorio al anular, aviso de sello `appt_` y enlace al ajuste manual en la
anulación, "Última visita" en la zona del negocio; aviso suave en la caja si el cliente ya recibió hoy el sello de una cita.

Resuelto en INC-14 (revisión PO de INC-14, aprobada): el sello del invitado cuando se registra (decisión 1): solo con "Dar sello"
si la visita se vincula el mismo día local; después, sin sello (ajuste manual si corresponde).

Pendiente: KPIs y segmentos que lean días (INC-06, INC-09); verificación
manual en el navegador.
