import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { resetEnvCache } from "@/server/env";
import { amplifyMigrations } from "../../scripts/amplify-migrations-lib";

afterEach(async () => {
  await disconnectPrisma();
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("conexión en producción", () => {
  it("arranca con el rol de la app, que no puede omitir RLS", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_URL", "smtp://localhost:1");
    resetEnvCache();
    await disconnectPrisma();
    await expect(prismaBase().$queryRaw`SELECT 1 AS ok`).resolves.toEqual([{ ok: 1 }]);
  });
});

describe("migraciones generadas para Amplify", () => {
  it("se aplican en una base vacía, cada archivo en una transacción, y dejan RLS forzada", async (ctx) => {
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    const name = `amplify_check_${Date.now()}`;
    try {
      const { rows } = await admin.query("SELECT rolcreatedb FROM pg_roles WHERE rolname = current_user");
      if (!rows[0].rolcreatedb) return ctx.skip("el rol no puede crear bases");
      await admin.query(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
      const url = new URL(process.env.DATABASE_URL!);
      url.pathname = `/${name}`;
      const db = new pg.Client({ connectionString: url.toString(), options: "-c search_path=public,extensions" });
      await db.connect();
      try {
        await db.query("CREATE SCHEMA extensions"); // en Amplify lo crea la plataforma
        for (const [file, sql] of amplifyMigrations("prisma/migrations")) {
          await db.query("BEGIN");
          await db.query(sql).catch((e: Error) => {
            throw new Error(`${file}: ${e.message}`);
          });
          await db.query("COMMIT");
        }
        const forced = `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity ORDER BY 1`;
        const generated = (await db.query(forced)).rows;
        expect(generated.length).toBeGreaterThan(0);
        expect(generated).toEqual((await admin.query(forced)).rows);
      } finally {
        await db.end();
      }
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.end();
    }
  });
});
