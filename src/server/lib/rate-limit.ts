import { prismaBase } from "@/server/db/client";
import { errors } from "./errors";

/**
 * Rate limiting de ventana fija respaldado por PostgreSQL (funciona con varias instancias).
 * Devuelve true si la petición está permitida.
 */
export async function hitRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const rows = await prismaBase().$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limit_buckets (key, window_start, count) VALUES (${key}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      window_start = CASE WHEN rate_limit_buckets.window_start <= now() - make_interval(secs => ${windowSeconds})
                          THEN now() ELSE rate_limit_buckets.window_start END,
      count = CASE WHEN rate_limit_buckets.window_start <= now() - make_interval(secs => ${windowSeconds})
                   THEN 1 ELSE rate_limit_buckets.count + 1 END
    RETURNING count`;
  return (rows[0]?.count ?? 0) <= limit;
}

export async function enforceRateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  if (!(await hitRateLimit(key, limit, windowSeconds))) throw errors.rateLimited();
}

/** Limpieza periódica (llamada por el worker). */
export async function purgeRateLimitBuckets(olderThanSeconds = 86_400): Promise<number> {
  return prismaBase().$executeRaw`DELETE FROM rate_limit_buckets WHERE window_start < now() - make_interval(secs => ${olderThanSeconds})`;
}
