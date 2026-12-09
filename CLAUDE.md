# CLAUDE.md

This file guides Claude Code when working in this repository.

> **Status: planning stage.** No code exists yet. This file records decisions made so far.
> Update it as soon as real tooling, scripts and structure land: replace every *TBD* with the actual value.

## What this is

**microAppFidelity** is a **micro-frontend**: a small UI app meant to be loaded into a larger host shell rather than run as a standalone product. Keep that in mind:

- It must be able to mount and unmount cleanly inside the host (no global side effects left behind, no leaked listeners/timers).
- Avoid global CSS that could bleed into the host; scope styles (CSS Modules, CSS-in-JS, or a prefixed namespace).
- Shared dependencies (e.g. React) are expected to be provided by or shared with the host. Don't assume a dependency version without checking the host contract.
- It should also be runnable on its own for local development.

## Stack

- **React + TypeScript**
- Build tool / bundler: *TBD* (Vite or webpack)
- Micro-frontend integration mechanism: *TBD* (e.g. Module Federation, single-spa)
- Test runner: *TBD* (Vitest or Jest), with React Testing Library for components
- Package manager: *TBD*

## Commands

*TBD.* Fill these in once `package.json` exists:

| Task | Command |
|------|---------|
| Install | *TBD* |
| Dev server (standalone) | *TBD* |
| Build | *TBD* |
| Run all tests | *TBD* |
| Run a single test | *TBD* |
| Lint / typecheck | *TBD* |

## Conventions

### Tests are required
- Every change that adds or modifies behavior ships with unit tests in the same change.
- Bug fixes include a test that fails without the fix.
- Run the test suite before considering work done, and report failures honestly. Don't skip or delete failing tests to get green.

### Branch + PR workflow
- **Never commit directly to `main`.** Create a feature branch first (e.g. `feature/<short-name>`, `fix/<short-name>`).
- All changes reach `main` through a pull request.
- Keep PRs focused: one logical change per PR.

## Repository

- Remote: `origin` → https://github.com/jsolis29/microAppFidelity
- Default branch: `main`
