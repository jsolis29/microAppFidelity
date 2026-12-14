/** Detecta violaciones de unicidad (Prisma P2002 o SQLSTATE 23505 vía SQL crudo). */
export function isUniqueViolation(err: unknown, target?: string): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; meta?: { target?: unknown; driverAdapterError?: unknown }; message?: string };
  const hit = e.code === "P2002" || e.code === "23505" || /23505|unique constraint/i.test(e.message ?? "");
  if (!hit || !target) return hit;
  return JSON.stringify(e.meta ?? {}).includes(target) || (e.message ?? "").includes(target);
}

/**
 * Detecta violaciones de una restricción EXCLUDE (SQLSTATE 23P01), p. ej. la que impide la doble reserva.
 * Prisma no tiene código propio para este caso: se busca el SQLSTATE o el nombre de la restricción en el
 * error del adaptador de pg.
 */
export function isExclusionViolation(err: unknown, constraint?: string): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; meta?: unknown; message?: string; cause?: unknown };
  const blob = `${e.code ?? ""} ${e.message ?? ""} ${safeJson(e.meta)} ${safeJson(e.cause)}`;
  const hit = e.code === "23P01" || /23P01|exclusion constraint/i.test(blob);
  if (!hit || !constraint) return hit;
  return blob.includes(constraint);
}

function safeJson(v: unknown): string {
  try {
    return v === undefined ? "" : JSON.stringify(v);
  } catch {
    return "";
  }
}
