import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant } from "@/server/db/tenant";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { moduleEnabled } from "./service";

export interface CustomerVisitsSummary {
  total: number;
  fromAppointments: number;
  fromStamps: number;
  lastVisitAt: Date | null;
}

/**
 * Visitas de un cliente en el negocio, leídas de la vista `customer_visits` (citas atendidas con perfil +
 * sellos sin cita). La vista es `security_invoker`, así que RLS limita las filas al negocio del contexto.
 * Devuelve null si el módulo de citas no está activo (la ficha del cliente no muestra el bloque).
 */
export async function getCustomerVisits(actor: StaffActor, businessId: string, profileId: string): Promise<CustomerVisitsSummary | null> {
  assertPermission(actor, "customer:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    if (!(await moduleEnabled(tx, businessId))) return null;
    const [row] = await tx.$queryRaw<{ total: bigint; appointments: bigint; stamps: bigint; last: Date | null }[]>`
      SELECT count(*) AS total,
             count(*) FILTER (WHERE source = 'APPOINTMENT') AS appointments,
             count(*) FILTER (WHERE source = 'STAMP') AS stamps,
             max(visited_at) AS last
        FROM customer_visits
       WHERE business_id = ${businessId}::uuid AND profile_id = ${id}::uuid`;
    return {
      total: Number(row?.total ?? 0),
      fromAppointments: Number(row?.appointments ?? 0),
      fromStamps: Number(row?.stamps ?? 0),
      lastVisitAt: row?.last ?? null,
    };
  });
}
