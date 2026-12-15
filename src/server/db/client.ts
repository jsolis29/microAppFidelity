import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "@/server/env";

const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

// TimeZone=UTC en cada conexión: el adaptador interpreta timestamptz como UTC y el
// worker compara fechas escritas desde JS con now() de SQL. Si la zona del servidor
// fuera otra, ambos relojes divergirían (reintentos retrasados horas).
const SESSION_OPTIONS = "-c TimeZone=UTC";

type Adapter = Awaited<ReturnType<PrismaPg["connect"]>>;

/**
 * En Amplify no hay DATABASE_URL: la contraseña es un token de AWS que caduca, y db-js entrega uno
 * vigente a cada conexión nueva. En el resto de entornos se usa DATABASE_URL.
 */
async function pgAdapter(): Promise<PrismaPg> {
  const e = env();
  if (e.AMPLIFY_DATABASE_HOST) {
    const { createDatabaseConnector } = await import("@aws-amplifygen3/db-js");
    return new PrismaPg({ ...(await createDatabaseConnector().pgConfig()), options: SESSION_OPTIONS });
  }
  return new PrismaPg({ connectionString: e.DATABASE_URL, options: SESSION_OPTIONS });
}

/** Falla cerrado: con SUPERUSER o BYPASSRLS PostgreSQL ignora RLS y un negocio podría ver datos de otro. */
export async function assertRlsEnforced(conn: Pick<Adapter, "queryRaw">): Promise<void> {
  const res = await conn.queryRaw({
    sql: "SELECT (rolsuper OR rolbypassrls)::int FROM pg_roles WHERE rolname = current_user",
    args: [],
    argTypes: [],
  });
  if (Number(res.rows[0]?.[0] ?? 1) !== 0) {
    throw new Error("El rol de la base de datos omite Row Level Security (SUPERUSER o BYPASSRLS): usa un rol sin esos privilegios.");
  }
}

function createClient() {
  return new PrismaClient({
    adapter: {
      provider: "postgres",
      adapterName: "@prisma/adapter-pg",
      // Perezoso: la configuración de Amplify es asíncrona y prismaBase() no lo es.
      async connect() {
        const conn = await (await pgAdapter()).connect();
        if (env().NODE_ENV === "production") {
          try {
            await assertRlsEnforced(conn);
          } catch (e) {
            await conn.dispose();
            throw e;
          }
        }
        return conn;
      },
    },
  });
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
