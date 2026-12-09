/** Detecta violaciones de unicidad (Prisma P2002 o SQLSTATE 23505 vía SQL crudo). */
export function isUniqueViolation(err: unknown, target?: string): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; meta?: { target?: unknown; driverAdapterError?: unknown }; message?: string };
  const hit = e.code === "P2002" || e.code === "23505" || /23505|unique constraint/i.test(e.message ?? "");
  if (!hit || !target) return hit;
  return JSON.stringify(e.meta ?? {}).includes(target) || (e.message ?? "").includes(target);
}
