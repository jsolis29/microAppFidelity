# CLAUDE.md

This file guides Claude Code when working in this repository.

## What this is

**MiClubCR** (formerly SelloClub, then ClubCR; the local AWS profile and the old Amplify app, with its preview resources, keep `selloclub`): a multi-tenant SaaS for digital stamp loyalty cards (businesses, programs, customers,
stamps, rewards, Apple/Google Wallet). The UI is in Spanish and mobile-first. It is a modular
monolith. Next.js 16 (App Router, Server Actions) serves web and API, and a separate worker
process uses the same code.

- Design and decisions: `docs/ARCHITECTURE.md`
- Deployment: `docs/DEPLOYMENT.md`
- Wallets: `docs/WALLETS.md`
- WhatsApp por negocio: `docs/WHATSAPP.md`
- Status, blockers and next steps: `PROGRESS.md`. Keep it current.

## Stack

Next.js 16 + React 19 + TypeScript (strict), PostgreSQL (dev/test: embedded Postgres 18), Prisma 7
(`prisma-client` generator → `src/generated/prisma`, `@prisma/adapter-pg`), Zod 4, Tailwind 4 with
shadcn-style Radix components, Vitest, Playwright. npm.

## Commands

| Task | Command |
|------|---------|
| Install | `npm install` (runs `prisma generate`) |
| Dev database (embedded Postgres, port 54329) | `npm run db:start` (keep running) |
| Migrate / seed dev data | `npm run db:migrate` · `npm run db:seed` |
| Dev server | `npm run dev` |
| Wallet sync and WhatsApp worker | `npm run worker` |
| Build | `npm run build` |
| All unit + integration tests | `npm test` (spins up its own throwaway Postgres; or set `TEST_DATABASE_URL`) |
| Single test file / test | `npx vitest run tests/integration/loyalty.test.ts -t "canje atómico"` |
| E2E | `npm run test:e2e` (needs `db:start` + `db:seed`; seed admin password via `SEED_SUPER_ADMIN_PASSWORD`) |
| Lint / typecheck | `npm run lint` · `npm run typecheck` |

On Windows, Vitest sometimes fails every file at startup with `Cannot read properties of undefined (reading 'config')`
for about a minute after source files change (for example after `prisma generate`). It is not a test failure:
wait a minute and rerun. The cause is unknown; clearing the cache did not reliably help.

Note: `-t` filters skip earlier tests in the same file. Some integration files build state across tests, so run the whole file when in doubt.

## Architecture rules (don't break these)

- **Tenant data is only accessed through `withTenant(businessId, fn)` / `withPlatform(fn)`**
  (`src/server/db/tenant.ts`). They set the RLS context inside a transaction. Never query tenant
  tables with `prismaBase()` directly. RLS is `FORCE`d, and the app DB role must not be superuser or
  BYPASSRLS (a test checks this).
- **Authorize in the service layer** with `assertPermission(actor, perm, businessId)`
  (`src/server/auth/rbac.ts`). Never trust a client-sent `businessId`. Resources of another tenant
  return `NOT_FOUND`.
- Every input is validated with Zod via `parseInput`. Services throw `AppError` (`errors.*`), and Server
  Actions wrap with `runAction` to return an `ActionResult`.
- Stamp, redeem and adjust paths lock the card (`SELECT … FOR UPDATE`), use idempotency keys and write
  `stamp_transactions`. Any change to a card that has wallet passes must call `enqueueWalletSync`
  **in the same transaction**.
- Pure business rules go in `src/server/modules/loyalty/domain.ts` (unit-tested). I/O goes in `service.ts`.
- Schema changes: edit `prisma/schema.prisma` and create a migration. CHECK constraints, RLS policies and
  partial unique indexes live in hand-written SQL migrations. Composite FKs `(id, business_id)` live in
  the schema.
- DB connections force `TimeZone=UTC`. Code compares JS dates with SQL `now()`.
- UI strings go in `src/i18n/es.ts`. Don't pass functions from Server to Client Components (use
  serializable props). After setting a session cookie in an action, `redirect()` server-side.
- Wallet integrations need external credentials. Never claim they work without verifying against real Apple/Google.

## Conventions

### Tests are required
- Every change that adds or modifies behavior ships with tests in the same change: unit tests
  (`tests/unit`) for pure logic, integration tests (`tests/integration`, real Postgres) for services.
- Bug fixes include a test that fails without the fix.
- Run the suite (plus lint and typecheck) before considering work done, and report failures honestly. Don't
  skip or delete failing tests to get green.
- No fake data to make a feature look finished. Use mocks only in tests.

### Branch + PR workflow
- **Never commit directly to `main`.** Create a feature branch first (e.g. `feature/<short-name>`, `fix/<short-name>`).
- All changes reach `main` through a pull request. CI: `.github/workflows/ci.yml`.
- Keep PRs focused: one logical change per PR.
- Never commit secrets. `.env*` is gitignored except `.env.example`.

## Repository

- Remote: `origin` → https://github.com/jsolis29/microAppFidelity
- Default branch: `main`
