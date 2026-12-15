import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "@/server/env";
import { RDS_CA } from "./rds-ca";

const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

// TimeZone=UTC en cada conexión: el adaptador interpreta timestamptz como UTC y el
// worker compara fechas escritas desde JS con now() de SQL. Si la zona del servidor
// fuera otra, ambos relojes divergirían (reintentos retrasados horas).
const SESSION_OPTIONS = "-c TimeZone=UTC";

type Adapter = Awaited<ReturnType<PrismaPg["connect"]>>;

/** Conexión de DATABASE_URL. Con Amazon RDS se exige TLS y se verifica el certificado del servidor. */
export function poolConfig(url: string) {
  const u = new URL(url);
  if (!u.hostname.endsWith(".rds.amazonaws.com")) return { connectionString: url, options: SESSION_OPTIONS };
  u.search = ""; // un sslmode en la URL reemplazaría el objeto ssl
  // max: cada instancia de Amplify abre su propio pool y la base admite pocas conexiones.
  return { connectionString: u.toString(), options: SESSION_OPTIONS, ssl: { ca: RDS_CA, rejectUnauthorized: true }, max: 5 };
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
      async connect() {
        const conn = await new PrismaPg(poolConfig(env().DATABASE_URL)).connect();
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
