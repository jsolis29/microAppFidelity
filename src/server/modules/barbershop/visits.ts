import type { AppointmentStatus } from "@/generated/prisma/enums";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant } from "@/server/db/tenant";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { ACTIVE_APPOINTMENT_STATUSES } from "./appointments";
import { moduleEnabled } from "./service";
import { businessTimezone } from "./tx-helpers";

export interface CustomerVisitsSummary {
  /** Días con visita (una visita = un día local del negocio con actividad del cliente). */
  total: number;
  /** Días con al menos una cita atendida (un día con cita y sello por QR cuenta aquí). */
  fromAppointments: number;
  /** Días solo con sello (sin cita atendida). */
  fromStamps: number;
  lastVisitAt: Date | null;
  timezone: string;
}

/**
 * Visitas de un cliente en el negocio, contadas por DÍAS (vista `customer_visit_days`, que agrupa los eventos
 * de `customer_visits` por fecha local del negocio): una cita atendida y un sello por QR el mismo día son
 * una sola visita. Las vistas son `security_invoker`, así que RLS limita las filas al negocio del contexto.
 * Devuelve null si el módulo de citas no está activo (la ficha del cliente no muestra el bloque).
 */
export async function getCustomerVisits(actor: StaffActor, businessId: string, profileId: string): Promise<CustomerVisitsSummary | null> {
  assertPermission(actor, "customer:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    if (!(await moduleEnabled(tx, businessId))) return null;
    const [row] = await tx.$queryRaw<{ total: bigint; appointments: bigint; stamps: bigint; last: Date | null }[]>`
      SELECT count(*) AS total,
             count(*) FILTER (WHERE has_appointment) AS appointments,
             count(*) FILTER (WHERE NOT has_appointment) AS stamps,
             max(last_visited_at) AS last
        FROM customer_visit_days
       WHERE business_id = ${businessId}::uuid AND profile_id = ${id}::uuid`;
    return {
      total: Number(row?.total ?? 0),
      fromAppointments: Number(row?.appointments ?? 0),
      fromStamps: Number(row?.stamps ?? 0),
      lastVisitAt: row?.last ?? null,
      timezone: await businessTimezone(tx, businessId),
    };
  });
}

export interface UpcomingAppointment {
  id: string;
  startsAt: Date;
  serviceName: string;
  professionalName: string;
  status: AppointmentStatus;
  timezone: string;
}

/**
 * Todas las citas activas (PENDING o CONFIRMED) a futuro del cliente en el negocio, de la más próxima a la más lejana.
 * Lista vacía si no tiene ninguna o el módulo de citas no está activo. Para mostrar en la ficha del cliente sus citas
 * agendadas con acceso directo a cada una.
 */
export async function getUpcomingAppointments(actor: StaffActor, businessId: string, profileId: string): Promise<UpcomingAppointment[]> {
  assertPermission(actor, "appointment:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    if (!(await moduleEnabled(tx, businessId))) return [];
    const appts = await tx.appointment.findMany({
      where: { businessId, profileId: id, status: { in: [...ACTIVE_APPOINTMENT_STATUSES] }, startsAt: { gte: new Date() } },
      orderBy: { startsAt: "asc" },
      select: { id: true, startsAt: true, serviceName: true, status: true, professional: { select: { name: true } } },
    });
    if (appts.length === 0) return [];
    const timezone = await businessTimezone(tx, businessId);
    return appts.map((appt) => ({
      id: appt.id,
      startsAt: appt.startsAt,
      serviceName: appt.serviceName,
      professionalName: appt.professional?.name ?? "",
      status: appt.status,
      timezone,
    }));
  });
}
