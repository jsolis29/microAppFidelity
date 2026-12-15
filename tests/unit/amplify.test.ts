import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env, resetEnvCache } from "@/server/env";
import { assertRlsEnforced } from "@/server/db/client";
import { amplifyMigrations, toAmplifySql } from "../../scripts/amplify-migrations-lib";

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("migraciones de Amplify", () => {
  it("migrations/ está al día con prisma/migrations (si falla: npm run amplify:migrations)", () => {
    const expected = amplifyMigrations("prisma/migrations");
    expect(fs.readdirSync("migrations").sort()).toEqual([...expected.keys()]);
    for (const [name, sql] of expected) {
      expect(fs.readFileSync(`migrations/${name}`, "utf8").replace(/\r\n/g, "\n"), name).toBe(sql);
    }
  });

  it("adapta el esquema public y las extensiones, y deja el resto igual", () => {
    expect(toAmplifySql('-- CreateSchema\r\nCREATE SCHEMA IF NOT EXISTS "public";\r\n\r\nSELECT 1;\r\n')).toBe("SELECT 1;\n");
    expect(toAmplifySql("CREATE EXTENSION IF NOT EXISTS btree_gist;\n")).toBe(
      'create extension if not exists "btree_gist" with schema extensions cascade;\n',
    );
  });
});

describe("configuración en Amplify", () => {
  const setup = (vars: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
    resetEnvCache();
  };

  it("no exige DATABASE_URL si Amplify da la conexión", () => {
    setup({ DATABASE_URL: undefined, AMPLIFY_DATABASE_HOST: "db.example", BUCKET_NAME: "b" });
    expect(env().AMPLIFY_DATABASE_HOST).toBe("db.example");
  });

  it("exige una de las dos conexiones", () => {
    setup({ DATABASE_URL: undefined, AMPLIFY_DATABASE_HOST: undefined });
    expect(() => env()).toThrow("falta DATABASE_URL");
  });

  it("exige el bucket: el disco de Amplify es de solo lectura", () => {
    setup({ AMPLIFY_DATABASE_HOST: "db.example", BUCKET_NAME: undefined });
    expect(() => env()).toThrow("BUCKET_NAME");
  });
});

describe("assertRlsEnforced", () => {
  const conn = (rows: unknown[][]) => ({ queryRaw: async () => ({ columnNames: ["x"], columnTypes: [], rows }) }) as never;

  it("acepta un rol sin privilegios", async () => {
    await expect(assertRlsEnforced(conn([[0]]))).resolves.toBeUndefined();
  });

  it("rechaza un rol que omite RLS, y también si no se puede comprobar", async () => {
    await expect(assertRlsEnforced(conn([[1]]))).rejects.toThrow("Row Level Security");
    await expect(assertRlsEnforced(conn([]))).rejects.toThrow("Row Level Security");
  });
});
