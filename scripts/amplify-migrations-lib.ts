import fs from "node:fs";
import path from "node:path";

/**
 * Amplify aplica `migrations/<14 dígitos>_<nombre>.sql`; Prisma guarda `prisma/migrations/<id>/migration.sql`.
 * La fuente es siempre Prisma: aquí solo se copia, con dos ajustes que exige la base administrada.
 */
export function toAmplifySql(sql: string): string {
  return sql
    .replace(/\r\n/g, "\n")
    .replace(/^-- CreateSchema\nCREATE SCHEMA IF NOT EXISTS "public";\n+/m, "")
    .replace(/^CREATE EXTENSION IF NOT EXISTS "?([\w-]+)"?;$/gm, 'create extension if not exists "$1" with schema extensions cascade;');
}

export function amplifyMigrations(prismaDir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of fs.readdirSync(prismaDir).sort()) {
    const file = path.join(prismaDir, id, "migration.sql");
    if (!fs.existsSync(file)) continue;
    if (!/^\d{14}_\w+$/.test(id)) throw new Error(`Nombre de migración no válido para Amplify: ${id}`);
    out.set(`${id}.sql`, toAmplifySql(fs.readFileSync(file, "utf8")));
  }
  return out;
}
