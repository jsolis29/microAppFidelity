import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "@/server/env";

const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

function createClient() {
  // TimeZone=UTC en cada conexión: el adaptador interpreta timestamptz como UTC y el
  // worker compara fechas escritas desde JS con now() de SQL. Si la zona del servidor
  // fuera otra, ambos relojes divergirían (reintentos retrasados horas).
  const adapter = new PrismaPg({ connectionString: env().DATABASE_URL, options: "-c TimeZone=UTC" });
  return new PrismaClient({ adapter });
}

/**
 * Cliente base. NO usarlo directamente para datos de un tenant:
 * usar withTenant() / withPlatform() de ./tenant, que fijan el contexto RLS.
 */
export function prismaBase(): PrismaClient {
  if (!globalForPrisma.__prisma) globalForPrisma.__prisma = createClient();
  return globalForPrisma.__prisma;
}

export async function disconnectPrisma() {
  await globalForPrisma.__prisma?.$disconnect();
  globalForPrisma.__prisma = undefined;
}
