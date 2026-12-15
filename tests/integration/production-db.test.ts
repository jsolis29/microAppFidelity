import { afterEach, describe, expect, it, vi } from "vitest";
import { assertRlsEnforced, disconnectPrisma, poolConfig, prismaBase } from "@/server/db/client";
import { env, resetEnvCache } from "@/server/env";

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

  it("rechaza un rol que omite RLS, y también si no se puede comprobar", async () => {
    const conn = (rows: unknown[][]) => ({ queryRaw: async () => ({ columnNames: ["x"], columnTypes: [], rows }) }) as never;
    await expect(assertRlsEnforced(conn([[0]]))).resolves.toBeUndefined();
    await expect(assertRlsEnforced(conn([[1]]))).rejects.toThrow("Row Level Security");
    await expect(assertRlsEnforced(conn([]))).rejects.toThrow("Row Level Security");
  });

  it("con RDS verifica el certificado aunque la URL pida menos", () => {
    const cfg = poolConfig("postgresql://u:p@x.abc.us-east-2.rds.amazonaws.com:5432/db?sslmode=no-verify");
    expect(cfg).toMatchObject({ ssl: { rejectUnauthorized: true, ca: expect.stringContaining("BEGIN CERTIFICATE") } });
    expect(cfg.connectionString).not.toContain("sslmode");
  });

  it("fuera de RDS usa la URL tal cual", () => {
    const url = "postgresql://u:p@localhost:5432/db?sslmode=disable";
    expect(poolConfig(url)).toEqual({ connectionString: url, options: "-c TimeZone=UTC" });
  });

  it("en Amplify exige el bucket: su disco es de solo lectura", () => {
    vi.stubEnv("AMPLIFY_APP_NAME", "selloclub");
    vi.stubEnv("BUCKET_NAME", "");
    resetEnvCache();
    expect(() => env()).toThrow("BUCKET_NAME");
  });
});
