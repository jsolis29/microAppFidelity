import { inject } from "vitest";

process.env.DATABASE_URL = inject("databaseUrl");
process.env.APP_URL ??= "http://localhost:3000";
process.env.STORAGE_DIR ??= ".data/test-uploads";
// Las integraciones de wallet quedan sin configurar en pruebas salvo que una prueba las simule.
for (const k of Object.keys(process.env)) {
  if (k.startsWith("APPLE_") || k.startsWith("GOOGLE_WALLET_")) delete process.env[k];
}
