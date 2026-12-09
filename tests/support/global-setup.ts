/**
 * Levanta un PostgreSQL real y efímero para la suite (puerto libre, directorio temporal),
 * aplica las migraciones con `prisma migrate deploy` y lo elimina al terminar.
 * Si TEST_DATABASE_URL está definido (CI con servicio PostgreSQL), se usa ese.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { startEmbeddedPostgres } from "../../scripts/embedded-pg";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const addr = srv.address();
      srv.close(() => (typeof addr === "object" && addr ? resolve(addr.port) : reject(new Error("sin puerto"))));
    });
  });
}

export default async function setup(project: TestProject) {
  let url = process.env.TEST_DATABASE_URL;
  let stop: (() => Promise<void>) | undefined;
  let dir: string | undefined;

  if (!url) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selloclub-test-"));
    const db = await startEmbeddedPostgres({
      dataDir: path.join(dir, "pg"),
      port: await freePort(),
      persistent: false,
      database: "selloclub_test",
      appUser: "selloclub_app",
      appPassword: "test_only_password",
    });
    url = db.url;
    stop = db.stop;
  }

  const prismaCli = path.resolve("node_modules/prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });

  project.provide("databaseUrl", url);

  return async () => {
    await stop?.();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  };
}
