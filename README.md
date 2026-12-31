# Mittally

A standalone personal transaction and tag tracker (CNY, single user) built with SvelteKit 2, Svelte 5, TypeScript, **SQLite** (`better-sqlite3`, for local development, tests, and lightweight Litestream-backed hosting), and optional **PostgreSQL** (`pg`).

> **Deployment status: Offline (local-only).** All Azure resources (`rg-mittally`) have been torn down to avoid ongoing hosting fees while the app is refined locally. See [`RUNBOOK.md`](RUNBOOK.md) to re-provision when ready.

## Current Progress

- **M0 (Foundations):** Done — SvelteKit scaffold, migration runner, integer-fen money/date/activity domain modules, PRD §10 fixtures A + B.
- **M1 (First workflow):** Done — Cash/Credit accounts, transaction entry, inline tags, tag totals, Playwright E2E.
- **M2 (Core ledger):** Done — Split transactions with per-line categories & tags, managed payees (autocomplete, last-used category prefill, merge), flat categories, atomic transfers, edit/delete with `If-Version` stale-edit guard, `Idempotency-Key` creates, full register filters (`Any/All`, `Untagged`, search), and bulk tagging.
- **M3 (Reports & reconciliation):** Done — Overview/Monthly/Category/Tag reports with custom date ranges & drill-down, cleared/reconciled states, YNAB-style reconcile flow with adjustments, reconciled-edit confirmation, and cursor pagination.
- **M4 (Schedules & working-day calendar):** Done — Drift-free recurrence (`once`/`daily`/`weekly`/`monthly`/`yearly` with month-end clamping), Chinese working-day calendar (weekends, official holidays, 调休 makeup workdays) with editor UI, YNAB-style Needs-approval queue (approve / edit & approve / skip, nav badge), and greyed-out upcoming rows in Register.
- **M5 (Recovery):** Done — Versioned full JSON export (`/api/export`), full invariant validation + automatic pre-restore safety backup + atomic replace-restore (`/api/restore` and `/settings` UI with typed confirmation), and migration upgrade tests.
- **UI & UX Refinements:** Done — Simplified Chinese (`zh`) default UI with `中文 / EN` toggle; modern left-sidebar Linear/Mercury light theme; reusable searchable `Combobox` for Account/Category/Payee; YNAB-style inline payee creation + Transfer-as-Payee; account notes & same-name-across-types support; inline current-balance adjustment; collapsible Create Account panel; direct "Mark as cleared" toggle on entry; color-coded `U`/`C`/`R` status pills & legend.
- **M6 (Production readiness):** Done — Single-user `argon2id` password auth + 256-bit HttpOnly rolling sessions + login rate limiting + `/login` + `/settings` password change + `pnpm reset-password`; `pnpm backup` & `pnpm restore-drill`; 50k-row / 200-tag / 20-account benchmark (all queries p95 < 110 ms vs. 300 ms target); `RUNBOOK.md`.
- **M8 (Cloud hosting & Litestream infra):** Implemented — **Currently Offline**. Unified async `DbClient` (SQLite with `WAL`/Litestream or PostgreSQL via `DATABASE_URL`), `Dockerfile` with Litestream v0.5, GHCR publish workflow (`.github/workflows/publish.yml`), and `RUNBOOK.md`. Cloud resources in Azure (`rg-mittally`) were torn down to avoid fees during further UX/feature polish.
- **Next — Local Polish & Re-launch (M7):** Address daily-use UX/feature issues locally (`pnpm dev:personal`), then re-provision cloud hosting and complete acceptance checks **15–17**.

## Local Development

```bash
pnpm install
pnpm seed        # seed data/dev.sqlite with PRD §10 fixtures A + B
pnpm dev         # run against data/dev.sqlite (shows DEMO DATA / 演示数据 badge)
```

To run against an isolated personal database (never touched by `pnpm seed`):

```bash
pnpm dev:personal   # uses data/personal.sqlite
```

To run against local PostgreSQL 16 via Docker Compose:

```bash
docker compose up --build
```

## Testing & Verification

```bash
pnpm test          # Vitest unit, service, auth, and Postgres compat tests (146 tests)
pnpm test:e2e      # Playwright browser E2E tests against an isolated temp DB (6 specs)
pnpm benchmark     # 50,000-transaction performance benchmark (target p95 < 300 ms)
pnpm check         # Svelte / TypeScript diagnostics
pnpm lint          # Prettier + ESLint
pnpm build         # Production @sveltejs/adapter-node build
```

## Project Documentation

- [`PERSONAL_FINANCE_PRD.md`](PERSONAL_FINANCE_PRD.md) — Product requirements (v2.0) and acceptance fixtures.
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Architecture, schema, API contracts, and milestones (M0–M8).
- [`PERSONAL_FINANCE_CONTEXT.md`](PERSONAL_FINANCE_CONTEXT.md) — Project handoff and current status.
- [`RUNBOOK.md`](RUNBOOK.md) — Azure Container Apps + Managed PostgreSQL deployment, updates, PITR backups, and password recovery.
