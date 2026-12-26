import { prismaBase } from "@/server/db/client";
import { env } from "@/server/env";
import { clientIp, ipKey } from "./client-ip";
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

/**
 * Límite por IP para route handlers públicos. Devuelve true si se superó (hay que responder 429).
 * Se corta ANTES del trabajo caro (consultas, descifrado, render con sharp, firma de pases) para que una ráfaga
 * desde una sola conexión no agote CPU ni la base. La IP se toma de X-Forwarded-For de forma no falsificable.
 */
export async function ipRateLimited(req: Request, prefix: string, limit: number, windowSeconds: number): Promise<boolean> {
  const ip = ipKey(clientIp(req.headers.get("x-forwarded-for"), env().TRUSTED_PROXY_HOPS));
  return !(await hitRateLimit(`${prefix}:${ip}`, limit, windowSeconds));
}

/** Limpieza periódica (llamada por el worker). */
export async function purgeRateLimitBuckets(olderThanSeconds = 86_400): Promise<number> {
  return prismaBase().$executeRaw`DELETE FROM rate_limit_buckets WHERE window_start < now() - make_interval(secs => ${olderThanSeconds})`;
}
