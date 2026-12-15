import { defineConfig, devices } from "@playwright/test";

/**
 * E2E contra la app real y una base de datos real.
 * Local: `npm run db:start` (otra terminal) + `npm run db:seed`, y luego `npm run test:e2e`.
 * CI: el workflow levanta PostgreSQL, migra y siembra antes. Se usa `next dev` también en CI
 * porque el buzón de prueba lee los correos de .data/dev-mail (solo sin SMTP, fuera de producción);
 * el build de producción se valida en su propio job.
 */
/** Puerto del servidor de pruebas. Con E2E_PORT distinto de 3000 se puede correr junto a un `npm run dev` propio. */
const PORT = Number(process.env.E2E_PORT ?? 3000);

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    locale: "es-CO",
  },
  projects: [{ name: "mobile-chrome", use: { ...devices["Pixel 7"] } }],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
