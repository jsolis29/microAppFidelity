/**
 * Lista "no contactar" por número (INC-09, PRO-RN-23). Bloquea un número para promociones aunque tenga
 * consentimiento, y sobrevive a nuevos registros porque no depende del perfil.
 *
 * - Ver la lista: `consent:read` (OWNER, MANAGER, super admin en lectura).
 * - Agregar o quitar: `contact:exclude` (OWNER y MANAGER).
 * - Quitar NO borra: marca `removed_at`/`removed_by_id` (historial; el trigger de la BD solo admite ese cambio).
 *   Volver a agregar el número crea una fila nueva.
 * - Auditoría sin el número (como el consentimiento): `contact_exclusion.added|removed` con el motivo y el origen.
 */
import type { ContactExclusionReason } from "@/generated/prisma/enums";
import { t } from "@/i18n";
import { assertPermission, type StaffActor } from "@/server/auth/rbac";
import { withTenant, type Tx } from "@/server/db/tenant";
import { audit } from "@/server/lib/audit";
import { AppError, errors } from "@/server/lib/errors";
import type { RequestContext } from "@/server/lib/request-context";
import { parseInput, uuidSchema } from "@/server/lib/validation";
import { isE164, normalizePhone } from "./phone";
import { addExclusionSchema, addProfileExclusionSchema } from "./schemas";

const e = t.exclusions.errors;
const NOT_FOUND = () => errors.notFound("El número");
const HISTORY_LIMIT = 20;

/** Números con exclusión vigente del negocio (para el cálculo de contactables). */
export async function activeExcludedPhonesTx(tx: Tx, businessId: string): Promise<Set<string>> {
  const rows = await tx.contactExclusion.findMany({ where: { businessId, removedAt: null }, select: { phoneE164: true } });
  return new Set(rows.map((r) => r.phoneE164));
}

/** Inserta la exclusión si el número no tiene una vigente (índice único parcial; sin abortar la transacción). */
async function insertExclusionTx(
  tx: Tx,
  actor: StaffActor,
  input: { businessId: string; phoneE164: string; reason: ContactExclusionReason; source: "LIST" | "PROFILE"; profileId?: string },
  ctx: RequestContext,
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO contact_exclusions (id, business_id, phone_e164, reason, created_by_id)
    VALUES (gen_random_uuid(), ${input.businessId}::uuid, ${input.phoneE164}, ${input.reason}::"ContactExclusionReason", ${actor.userId}::uuid)
    ON CONFLICT (business_id, phone_e164) WHERE removed_at IS NULL DO NOTHING
    RETURNING id`;
  const id = rows[0]?.id;
  if (!id) return { changed: false as const };
  await audit(tx, actor, {
    businessId: input.businessId,
    action: "contact_exclusion.added",
    entityType: "contact_exclusion",
    entityId: id,
    metadata: { reason: input.reason, source: input.source, ...(input.profileId ? { profileId: input.profileId } : {}) },
    ip: ctx.ip,
  });
  return { changed: true as const, id };
}

/** Lista vigente y los últimos quitados (historial), con el nombre de quien los agregó. */
export async function listContactExclusions(actor: StaffActor, businessId: string) {
  assertPermission(actor, "consent:read", businessId);
  return withTenant(businessId, async (tx) => {
    const [active, removed] = await Promise.all([
      tx.contactExclusion.findMany({ where: { businessId, removedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
      tx.contactExclusion.findMany({ where: { businessId, removedAt: { not: null } }, orderBy: { removedAt: "desc" }, take: HISTORY_LIMIT }),
    ]);
    const ids = [...new Set([...active, ...removed].flatMap((r) => [r.createdById, r.removedById]).filter((x): x is string => !!x))];
    const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    const view = (r: (typeof active)[number]) => ({
      id: r.id,
      phoneE164: r.phoneE164,
      reason: r.reason,
      createdAt: r.createdAt,
      createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
      removedAt: r.removedAt,
      removedByName: r.removedById ? (names.get(r.removedById) ?? null) : null,
    });
    return { active: active.map(view), removed: removed.map(view) };
  });
}

/** Agregar un número escrito a mano (se normaliza con el país del negocio). Repetir no hace nada. */
export async function addContactExclusion(actor: StaffActor, businessId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "contact:exclude", businessId);
  const data = parseInput(addExclusionSchema, input);
  return withTenant(businessId, async (tx) => {
    const { country } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { country: true } });
    const n = normalizePhone(data.phone, country);
    if (!n.ok) throw new AppError("VALIDATION", e.phoneInvalid, { phone: [e.phoneInvalid] });
    return insertExclusionTx(tx, actor, { businessId, phoneE164: n.e164, reason: data.reason, source: "LIST" }, ctx);
  });
}

/** "No contactar" desde la ficha del cliente: bloquea el teléfono E.164 del perfil. */
export async function addProfileContactExclusion(actor: StaffActor, businessId: string, profileId: string, input: unknown, ctx: RequestContext) {
  assertPermission(actor, "contact:exclude", businessId);
  const id = parseInput(uuidSchema, profileId);
  const data = parseInput(addProfileExclusionSchema, input ?? {});
  return withTenant(businessId, async (tx) => {
    const p = await tx.customerBusinessProfile.findFirst({ where: { id, businessId }, select: { phoneE164: true, anonymizedAt: true } });
    if (!p) throw errors.notFound("El cliente");
    if (p.anonymizedAt || !p.phoneE164 || !isE164(p.phoneE164)) throw errors.precondition(e.noProfilePhone);
    return insertExclusionTx(tx, actor, { businessId, phoneE164: p.phoneE164, reason: data.reason, source: "PROFILE", profileId: id }, ctx);
  });
}

/** Quitar de la lista (queda en el historial). Una exclusión de otro negocio responde NOT_FOUND. */
export async function removeContactExclusion(actor: StaffActor, businessId: string, exclusionId: string, ctx: RequestContext) {
  assertPermission(actor, "contact:exclude", businessId);
  const id = parseInput(uuidSchema, exclusionId);
  return withTenant(businessId, async (tx) => {
    const rows = await tx.$queryRaw<{ removed_at: Date | null; reason: ContactExclusionReason }[]>`
      SELECT removed_at, reason FROM contact_exclusions WHERE id = ${id}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
    const row = rows[0];
    if (!row) throw NOT_FOUND();
    if (row.removed_at) return { changed: false };
    // La hora sale de la BD, como created_at: con new Date() (reloj de Node) quitar en el mismo
    // milisegundo en que se agregó podía quedar antes de created_at y violar contact_exclusions_removed_chk.
    await tx.$executeRaw`
      UPDATE contact_exclusions SET removed_at = GREATEST(now(), created_at), removed_by_id = ${actor.userId}::uuid
      WHERE id = ${id}::uuid`;
    await audit(tx, actor, {
      businessId,
      action: "contact_exclusion.removed",
      entityType: "contact_exclusion",
      entityId: id,
      metadata: { reason: row.reason },
      ip: ctx.ip,
    });
    return { changed: true };
  });
}

/** ¿El teléfono del perfil está en la lista? (ficha del cliente; `consent:read`). */
export async function getProfileExclusion(actor: StaffActor, businessId: string, profileId: string) {
  assertPermission(actor, "consent:read", businessId);
  const id = parseInput(uuidSchema, profileId);
  return withTenant(businessId, async (tx) => {
    const p = await tx.customerBusinessProfile.findFirst({ where: { id, businessId }, select: { phoneE164: true } });
    if (!p) throw errors.notFound("El cliente");
    if (!p.phoneE164) return null;
    const ex = await tx.contactExclusion.findFirst({ where: { businessId, phoneE164: p.phoneE164, removedAt: null }, select: { id: true, reason: true, createdAt: true } });
    return ex;
  });
}
