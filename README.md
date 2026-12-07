# Mittally

A standalone personal transaction and tag tracker (CNY, single user, self-hosted SQLite) built with SvelteKit 2, Svelte 5, TypeScript, and `better-sqlite3`.

## Current Progress

- **M0 (Foundations):** Done — SvelteKit scaffold, SQLite migration runner, integer-fen money/date/activity domain modules, PRD §10 fixtures A + B.
- **M1 (First workflow):** Done — Cash/Credit accounts, transaction entry, inline tags, tag totals, Playwright E2E.
- **M2 (Core ledger):** Done — Split transactions with per-line categories & tags, managed payees (autocomplete, last-used category prefill, merge), flat categories, atomic transfers, edit/delete with `If-Version` stale-edit guard, `Idempotency-Key` creates, full register filters (`Any/All`, `Untagged`, search), and bulk tagging.
- **M3 (Reports & reconciliation):** Done — Overview/Monthly/Category/Tag reports with custom date ranges & drill-down, cleared/reconciled states, YNAB-style reconcile flow with adjustments, reconciled-edit confirmation, and cursor pagination.
- **M4 (Schedules & working-day calendar):** Done — Drift-free recurrence (`once`/`daily`/`weekly`/`monthly`/`yearly` with month-end clamping), Chinese working-day calendar (weekends, official holidays, 调休 makeup workdays) with editor UI, YNAB-style Needs-approval queue (approve / edit & approve / skip, nav badge), and greyed-out upcoming rows in Register.
- **M5 (Recovery):** Done — Versioned full JSON export (`/api/export`), full invariant validation + automatic pre-restore safety backup + atomic replace-restore (`/api/restore` and `/settings` UI with typed confirmation), and migration upgrade tests.
- **QoL & i18n:** Simplified Chinese (`zh`) default UI with `中文 / EN` header toggle; `pnpm dev:personal` for an isolated personal SQLite DB alongside the seeded demo DB.
- **Next:** **M6** (Production readiness: auth, HTTPS, Azure VM deploy, off-VM backups + scripted restore drill, 50k-row perf check, runbook), **M7** (Launch), and optional **M8** (Post-launch infra upgrade).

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

Reset the demo database anytime:

```bash
pnpm seed:reset
```

## Testing & Verification

```bash
pnpm test        # Vitest unit, service, and acceptance tests (135 tests)
pnpm test:e2e    # Playwright browser E2E tests against an isolated temp DB (6 specs)
pnpm check       # Svelte / TypeScript diagnostics
pnpm lint        # Prettier + ESLint
pnpm build       # Production @sveltejs/adapter-node build
```

## Project Documentation

- [`PERSONAL_FINANCE_PRD.md`](PERSONAL_FINANCE_PRD.md) — Product requirements (v2.0) and acceptance fixtures.
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Architecture, schema, API contracts, and milestones (M0–M8).
- [`PERSONAL_FINANCE_CONTEXT.md`](PERSONAL_FINANCE_CONTEXT.md) — Project handoff and current status.
