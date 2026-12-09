/**
 * PostgreSQL embebido (binarios oficiales vía npm) para desarrollo y pruebas
 * en máquinas sin Docker. NO usar en producción.
 *
 * Crea un rol de aplicación sin SUPERUSER ni BYPASSRLS: con el superusuario
 * PostgreSQL ignoraría las políticas de Row Level Security.
 */
import EmbeddedPostgres from "embedded-postgres";

export interface EmbeddedDb {
  url: string;
  stop: () => Promise<void>;
}

export async function startEmbeddedPostgres(opts: {
  dataDir: string;
  port: number;
  persistent: boolean;
  database: string;
  appUser: string;
  appPassword: string;
}): Promise<EmbeddedDb> {
  const pg = new EmbeddedPostgres({
    databaseDir: opts.dataDir,
    user: "postgres",
    password: "postgres",
    port: opts.port,
    persistent: opts.persistent,
    initdbFlags: ["--encoding=UTF8", "--locale=C", "--auth=scram-sha-256"],
    onLog: () => {},
  });
  const fs = await import("node:fs");
  if (!fs.existsSync(`${opts.dataDir}/PG_VERSION`)) await pg.initialise();
  await pg.start();

  const admin = pg.getPgClient();
  await admin.connect();
  try {
    const role = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [opts.appUser]);
    if (role.rowCount === 0) {
      // Identificadores fijos controlados por nosotros; la contraseña va como literal escapado.
      const pw = opts.appPassword.replace(/'/g, "''");
      await admin.query(`CREATE ROLE "${opts.appUser}" LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE PASSWORD '${pw}'`);
      // CREATEDB solo para que Prisma pueda crear la shadow database en `migrate dev`.
      await admin.query(`ALTER ROLE "${opts.appUser}" CREATEDB`);
    }
    const db = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [opts.database]);
    if (db.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${opts.database}" OWNER "${opts.appUser}" ENCODING 'UTF8' TEMPLATE template0`);
    }
  } finally {
    await admin.end();
  }

  const url = `postgresql://${opts.appUser}:${encodeURIComponent(opts.appPassword)}@localhost:${opts.port}/${opts.database}`;
  return { url, stop: () => pg.stop() };
}
