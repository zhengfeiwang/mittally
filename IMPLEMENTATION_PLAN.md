# Personal Finance Tracker — Technical Implementation Plan

**Status:** v2.0 — Milestones **M0–M5 complete** (plus Simplified Chinese default UI and `dev:personal` local workflow). Next up: **M6 (Production readiness: auth, HTTPS, Azure VM deploy, off-VM backups & runbook)**.

**How to read:** Items under **Decided** were chosen by the owner (in the PRD or during planning). Items under **Recommended** are engineering defaults that resolve PRD Section 12 open items; flag anything you want changed before the corresponding milestone starts.

## 1. Decisions locked by this plan

| Item            | Decision                                                                                                                                                                                              | Source                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Stack           | SvelteKit (TypeScript, Node runtime) + SQLite via `better-sqlite3`; single project                                                                                                                    | Owner, 2026-09-21      |
| UI language     | Simplified Chinese (`zh`) as default display language with an in-header `中文 / EN` switcher (`mittally_locale` cookie); all user-facing strings routed through typed dictionaries (`zh.ts`, `en.ts`) | Owner, 2026-12-06      |
| Timezone        | "Today" and month boundaries use **Asia/Shanghai (UTC+8)**, computed server-side; transaction dates remain calendar dates and never shift with device timezone                                        | Owner, 2026-09-21      |
| Currency        | CNY only, integer fen storage, two decimals                                                                                                                                                           | PRD §6.1 (approved)    |
| Architecture    | Server-hosted SQLite, online-only browsers, one backend instance                                                                                                                                      | PRD §9 (approved)      |
| Account classes | **Cash** ("direct envelope": wallet, debit card, savings, digital wallet, other) and **Credit** ("deferred payment pool": credit card, other)                                                         | Owner, 2026-12-03 (v2) |
| Splits & tags   | Transactions have 1+ lines; categories and tags attach to **lines**; reports aggregate lines and show both line count and distinct transaction count                                                  | Owner, 2026-12-03 (v2) |
| Payees          | Managed payee list with autocomplete, last-used category prefill, rename, merge, archive                                                                                                              | Owner, 2026-12-03 (v2) |
| Scheduling      | Recurring templates with a YNAB-style **Needs approval** queue; optional shift to previous/next Chinese working day (weekends, public holidays, 调休)                                                 | Owner, 2026-12-03 (v2) |
| Reconciliation  | Uncleared/cleared/reconciled states + "Is your current balance ¥X?" flow; mismatches post a reconciliation adjustment (excluded from activity totals)                                                 | Owner, 2026-12-03 (v2) |
| Budget          | None for now; model stays clean so category/month budgeting can be added later                                                                                                                        | Owner, 2026-12-03 (v2) |

### Recommended policies being resolved here (flag if any concern)

These are the PRD's "unsummarized, recommended" edge policies. This plan adopts the PRD defaults:

1. Ordinary entries dated before an account's opening date are rejected until the opening date is adjusted (TXN-07).
2. An archived account must be reopened before its financial entries are edited (ACC-07).
3. Tags with memberships cannot be deleted, only archived; archived tag names stay reserved (TAG-10).
4. Tag edits on either transfer side mirror to the whole pair, once (TAG-07, TRF-03).
5. Restore fully replaces the current dataset after validation, with a safety backup taken first (STO-05).
6. Name normalization (accounts, categories, tags, payees): trim, Unicode NFC, case-fold for uniqueness; display name preserves what the user typed (TAG-02, PAY-01).
7. Upcoming scheduled occurrences appear greyed out in registers but never affect balances or activity totals (RPT-10).

## 2. Stack and project structure

### Stack with rationale

| Choice          | Recommendation                                                 | Rationale                                                                                                                                                                                                   |
| --------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework       | **SvelteKit 2 + Svelte 5, TypeScript**                         | One codebase serves UI and API; small server footprint suits a single Azure VM; forms and reactive lists are low-boilerplate for an entry-heavy app.                                                        |
| Server adapter  | `@sveltejs/adapter-node`                                       | Produces a plain Node server to run under systemd on the VM.                                                                                                                                                |
| Database access | **`better-sqlite3`** with hand-written SQL migrations          | Synchronous, single-writer-correct, native `db.backup()` support for consistent snapshots, transactions are trivially atomic. Full SQL control matters for line/tag aggregation queries. Avoid a heavy ORM. |
| Validation      | `zod` at the API boundary                                      | One schema per request shape, shared error format.                                                                                                                                                          |
| Auth            | Hand-rolled single-user password + session cookie              | One user; OAuth/Clerk/etc. add vendors without value. See §5.4.                                                                                                                                             |
| Tests           | **Vitest** (domain/service/API) + **Playwright** (browser E2E) | Standard SvelteKit pairing; Playwright covers the agreed browser matrix.                                                                                                                                    |
| Money/dates     | Own small modules (`money.ts`, `dates.ts`, `schedule.ts`)      | Integer-fen math without floats; `Intl` with explicit `timeZone: 'Asia/Shanghai'` for "today"; pure recurrence and working-day math. No date library dependency needed.                                     |
| Package manager | `pnpm`                                                         | Fast, strict; lockfile committed.                                                                                                                                                                           |

### Project layout

```text
mittally/
├── migrations/               # numbered SQL files, applied in order
├── data/                     # gitignored local SQLite files
├── src/
│   ├── lib/
│   │   ├── server/
│   │   │   ├── db/           # connection, migration runner, backup
│   │   │   ├── domain/       # money.ts, dates.ts, activity.ts, schedule.ts (pure, no I/O)
│   │   │   ├── calendar/     # bundled Chinese holiday/workday JSON files per year
│   │   │   ├── services/     # accounts, transactions, transfers, payees, tags,
│   │   │   │                 # categories, schedules, calendar, reconciliations,
│   │   │   │                 # reports, export/restore
│   │   │   └── auth/         # password, sessions
│   │   ├── strings/          # en.ts typed dictionary (i18n seam)
│   │   └── types.ts
│   ├── routes/
│   │   ├── api/...           # +server.ts JSON endpoints (thin: parse → service → respond)
│   │   └── (app)/...         # pages: register, accounts, tags, payees, schedules, reports, settings
├── scripts/
│   ├── seed.ts               # synthetic dev dataset (PRD §10 fixtures A + B)
│   ├── backup.ts             # consistent snapshot (+ optional Blob upload)
│   └── reset-password.ts     # owner recovery on the server
└── tests/
    ├── fixtures/             # prd-section-10.ts (fixtures A + B)
    ├── unit/                 # domain + DB constraint tests (Vitest)
    ├── api/                  # endpoint tests against isolated DBs
    └── e2e/                  # Playwright
```

Layering rule (from PRD §3, lesson A1): `domain` has no I/O; `services` take a DB handle and contain all financial rules; `routes/api` contains no financial logic; pages call the API. There is exactly one financial implementation used by dev, tests, and production.

## 3. Data layer

### Schema (`migrations/0001_init.sql`)

IDs are `TEXT` UUIDs — stable identities that survive export/restore and let acceptance checks compare IDs directly.

- `settings(key, value)` — `currency_code='CNY'`, `minor_unit='2'`.
- `accounts(id, name, name_normalized UNIQUE, class, type, archived, created_at, updated_at)` — `CHECK` ensures `class='cash'` uses `wallet | debit_card | savings | digital_wallet | other`, and `class='credit'` uses `credit_card | other`.
- `categories(id, name, name_normalized UNIQUE, archived, created_at, updated_at)`
- `tags(id, name, name_normalized UNIQUE, archived, created_at, updated_at)`
- `payees(id, name, name_normalized UNIQUE, last_category_id REFERENCES categories(id) ON DELETE SET NULL, archived, created_at, updated_at)`
- `transactions(id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, schedule_id, schedule_occurrence, version, created_at, updated_at)`
  - `kind IN ('ordinary', 'opening_balance', 'transfer', 'adjustment')`
  - `cleared IN ('uncleared', 'cleared', 'reconciled')`
  - `CHECK ((kind = 'transfer') = (transfer_id IS NOT NULL))`
  - `CHECK (kind = 'ordinary' OR payee_id IS NULL)`
  - `CHECK ((schedule_id IS NULL) = (schedule_occurrence IS NULL))`
  - Partial unique index on `(schedule_id, schedule_occurrence, account_id) WHERE schedule_id IS NOT NULL` prevents duplicate approval.
- `transaction_lines(id, transaction_id ON DELETE CASCADE, position, amount CHECK (amount <> 0), category_id, memo, UNIQUE(transaction_id, position))`
- `line_tags(line_id ON DELETE CASCADE, tag_id, PRIMARY KEY(line_id, tag_id))`
- `schedules(id, kind, account_id, to_account_id, payee_id, amount, notes, frequency, interval, anchor_date, end_date, end_after_count, working_day_rule, next_occurrence, active, version, created_at, updated_at)`
- `schedule_lines(id, schedule_id ON DELETE CASCADE, position, amount, category_id, memo, UNIQUE(schedule_id, position))`
- `schedule_line_tags(line_id ON DELETE CASCADE, tag_id, PRIMARY KEY(line_id, tag_id))`
- `calendar_years(year PRIMARY KEY, source, note, updated_at)` and `calendar_days(date PRIMARY KEY, day_type, name, source, updated_at)`
- `reconciliations(id, account_id, date, confirmed_balance, adjustment_transaction_id, created_at)`
- `idempotency_keys(key PRIMARY KEY, response, created_at)`

Indexes cover `transactions(account_id, date)`, `transactions(date)`, `transactions(kind)`, `transactions(payee_id)`, `transactions(transfer_id)`, `transaction_lines(transaction_id)`, `transaction_lines(category_id)`, `line_tags(tag_id, line_id)`, `schedule_lines(schedule_id)`, and `reconciliations(account_id, date)`.

### Invariants enforced in services (verified again on restore)

- Every transaction has ≥ 1 `transaction_lines` row, and `SUM(lines.amount) = transactions.amount` (SPL-02).
- Non-ordinary entries (`opening_balance`, `transfer`, `adjustment`) have exactly one line and no `category_id` (SPL-04). Opening and adjustment entries have no tags and no payee.
- Transfer = exactly two `transactions` sharing one `transfer_id`, different accounts, opposite nonzero amounts summing to zero, same date, one line each, mirrored notes and line tag memberships (TRF-02..04).
- At most one `opening_balance` entry per account, created as `reconciled`, editable only through the opening-balance action (TXN-07, REC-01).
- Ordinary entries: `amount ≠ 0`, `date ≤ today` (Asia/Shanghai), `date ≥ account opening date` (TXN-01, TXN-07, TXN-08).
- Editing amount/date/account or deleting a `reconciled` entry requires an explicit `confirmReconciled: true` flag (REC-06).
- Multi-row writes (transaction + lines + tags, transfer pair, bulk tag ops, payee merge, schedule approval, reconcile, restore) run inside `better-sqlite3` `db.transaction(...)` — all-or-nothing (STO-02).
- Foreign keys ON; WAL mode for safe concurrent reads during the single-writer workload.

### Migrations

`migrations/NNNN_name.sql` applied in order by a runner that records `schema_migrations`. Once real data exists, never edit an applied migration — add a new numbered file and test upgrading from an N−1 fixture (STO-06).

## 4. Domain layer (pure, fully unit-tested)

- **`money.ts`:** `parseFen(input) → ParseFenResult` — regex-validated decimal string, ≤ 2 decimals, no float accumulation, range-checked; `formatFen(fen) → "1,234.56"`.
- **`dates.ts`:** `todayShanghai()` (via `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })`), strict `YYYY-MM-DD` validation with real-calendar checks, inclusive range containment, month bounds, day-of-week and date arithmetic.
- **`activity.ts`:** given a unique set of matching ordinary lines (`{ amount, transactionId }[]`), compute `{ count, transactionCount, moneyIn, moneyOut, net }` per PRD v2 §6.2. `isOrdinary(kind)` excludes `opening_balance`, `transfer`, and `adjustment`.
- **`schedule.ts` (added in M4):** pure occurrence generator from `(anchor_date, frequency, interval, n)` with month-end clamping (no drift), plus `adjustWorkingDay(date, rule, calendar)` respecting weekends, loaded `calendar_days` overrides (holidays and 调休 workdays), and reporting `missingCalendarYear` warnings when a year is not in `calendar_years`.

### Tag query semantics (§6.4)

- One tag = line membership by ID (`EXISTS` on `line_tags`).
- **Any:** `EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id AND lt.tag_id IN (...))`.
- **All:** grouped subquery `SELECT line_id FROM line_tags WHERE tag_id IN (...) GROUP BY line_id HAVING COUNT(DISTINCT tag_id) = N`.
- Dedupe by `transaction_lines.id` — the outer query selects from `transaction_lines l JOIN transactions t ON t.id = l.transaction_id`, never sums over tag joins.
- Untagged = `NOT EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id)`; mutually exclusive with selected tags (TAG-06).
- No name/note substring matching anywhere in tag logic (acceptance checks 1–2).

### Balances

- `balance(account, D) = SUM(t.amount)` over all `transactions` of the account with `date ≤ D` (includes openings, transfers, adjustments; excludes scheduled occurrences).
- `clearedBalance(account) = SUM(t.amount)` where `cleared IN ('cleared', 'reconciled')`.
- Combined tracked balance sums across accounts **including archived**; the UI labels this scope (ACC-06). Credit-class negative balances display as "Owed CNY X".

## 5. API design

JSON REST-style endpoints under `/api`, thin handlers over services. All mutations require auth (at M6) and the CSRF header (§5.4).

### Endpoints

| Area           | Endpoints                                                                                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth           | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`                                                                                                                                                                   |
| Accounts       | `GET/POST /api/accounts`, `PATCH/DELETE /api/accounts/:id`, `POST /api/accounts/:id/archive`, `POST /api/accounts/:id/restore`, `PUT /api/accounts/:id/opening-balance`                                                               |
| Transactions   | `GET /api/transactions` (filters: date range, accounts, category, payee, tags+mode, untagged, direction, cleared, q, page), `POST /api/transactions`, `GET/PATCH/DELETE /api/transactions/:id`, `PATCH /api/transactions/:id/cleared` |
| Transfers      | `POST /api/transfers`, `PATCH/DELETE /api/transfers/:transferId` (transfer-level ops only, TRF-03)                                                                                                                                    |
| Categories     | `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`, archive/restore                                                                                                                                                       |
| Payees         | `GET/POST /api/payees`, `PATCH/DELETE /api/payees/:id`, `POST /api/payees/:id/merge`, archive/restore                                                                                                                                 |
| Tags           | `GET/POST /api/tags`, `PATCH/DELETE /api/tags/:id`, archive/restore, `POST /api/tags/bulk` `{ transactionIds, addTagIds, removeTagIds }`                                                                                              |
| Reconciliation | `GET /api/accounts/:id/reconcile/preview`, `POST /api/accounts/:id/reconcile`, `POST /api/accounts/:id/clear-through-today`, `GET /api/accounts/:id/reconciliations`                                                                  |
| Schedules      | `GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/:id`, `GET /api/schedules/due`, `GET /api/schedules/upcoming`, `POST /api/schedules/:id/approve`, `POST /api/schedules/:id/skip`                                              |
| Calendar       | `GET /api/calendar`, `PUT /api/calendar/:year`, `PUT/DELETE /api/calendar/days/:date`                                                                                                                                                 |
| Reports        | `GET /api/reports/overview`, `GET /api/reports/monthly`, `GET /api/reports/categories`, `GET /api/reports/tags` (all accept custom inclusive date range + shared filter params)                                                       |
| Recovery       | `GET /api/export` (versioned full JSON), `POST /api/restore`                                                                                                                                                                          |

### Contracts and failure behavior

- **Error shape:** `{ "error": { "code": "VALIDATION" | "CONFLICT" | "NOT_FOUND" | "UNAUTHENTICATED" | "RECONCILED_CONFIRMATION_REQUIRED" | …, "message": string, "fieldErrors": {…}? } }`. Forms render `fieldErrors` without discarding input (TXN-05).
- **Idempotent creates & approvals:** the client generates one UUID (`Idempotency-Key` header) per logical form submission or schedule approval; retries resend the same key. The server stores key → response and replays it instead of double-writing (acceptance checks 16, 24).
- **Stale-edit guard:** `GET` returns each record's `version`; `PATCH` must send `If-Version`. Mismatch → `409 CONFLICT` with the current record so the user can review, never silent overwrite (PRD §9 guardrail).
- **Pagination:** cursor-based on `(date, id)` — the register's deterministic tie order (TXN-03). Summary endpoints always aggregate the full matching set independent of paging (RPT-06).

### Auth (recommended design — PRD §12 open item)

- Single owner account. Password hashed with **argon2id**, hash stored server-side (settings table or env-mounted file, never in source control).
- Session: random 256-bit token, HttpOnly + SameSite=Lax cookie, `Secure` in production, 30-day rolling expiry, sessions table for revocation.
- CSRF: SameSite=Lax plus required custom header (`X-Requested-With: fetch`) on mutations.
- Login rate-limited (simple in-memory counter, e.g. 10 failures → 15 min lockout).
- Recovery: `pnpm reset-password` run over SSH on the VM. No email flow for one user.
- HTTPS terminates at Caddy on the VM (automatic Let's Encrypt renewal).

### Agent-readiness & API completeness notes (future)

All UI mutations already go through `/api/*` (pages only use read-only SSR `load` functions), and `Idempotency-Key`, `If-Version`, and structured JSON error responses are in place. To keep future agent/MCP integration straightforward:

- **API-first rule for new features:** Expose every new operation (read and write) via `/api/*` rather than SSR-only loaders or SvelteKit form actions.
- **Small read-endpoint gaps to fill when needed:**
  - Single-resource `GET` handlers (services already exist): `GET /api/accounts/:id`, `GET /api/categories/:id`, `GET /api/payees/:id`.
  - `GET /api/auth/me` (or `/api/auth/status`) to expose auth/password-configured status outside SSR loaders.
  - Optional listing/filtering conveniences: `GET /api/transfers` (or a `kind` filter on `GET /api/transactions`), `?includeArchived=false` on `GET /api/accounts`, and `newTagNames` support on `POST /api/tags/bulk`.
- **Agent authentication (separate design decision):** Auth currently relies on the `mittally_session` HttpOnly cookie plus the `X-Requested-With: fetch` CSRF header on mutations. When connecting an agent, consider adding Bearer API keys / Personal Access Tokens (potentially with read-only vs. read-write scopes, revocation in `/settings`, and CSRF-header exemption for Bearer-authenticated requests) rather than sharing the owner password.
- **Discoverability:** Route-level Zod schemas can later back an OpenAPI spec or a thin MCP server wrapper.

## 6. Frontend design (Svelte)

Pages (all responsive, phone-first forms):

1. **Register** (home): all-account transaction list with cleared-state toggle, split expand/collapse, greyed-out upcoming scheduled occurrences (labeled as scheduled, excluded from totals), filter bar (custom date range + presets, accounts, category, payee, tags with Any/All toggle, Untagged, direction, text search), active-filter chips with reset (RPT-07), bulk-select mode with selection count and Add/Remove Tags actions (TAG-07).
2. **Entry form** (new/edit transaction or transfer): account picker (active accounts only, grouped by Cash/Credit), date defaulting to today, money-in/out segmented control, total amount field, payee autocomplete with inline creation and last-used category prefill, single-line category/tags by default with an optional "Split" toggle that expands into line rows showing remaining unassigned amount (SPL-02). Tag field offers existing tags + inline creation with "select existing" on case-insensitive match (TAG-01/02). Save disabled while pending; server errors keep all input.
3. **Accounts:** grouped by Cash and Credit, showing balance ("Owed CNY X" for negative credit), cleared balance, combined tracked balance (labeled as including archived), Reconcile button ("Is your current balance CNY X?" dialog), create/rename/archive/restore, opening-balance action, register per account.
4. **Tags:** list with per-tag line/transaction counts and totals, rename/archive/restore, click-through to filtered view with visible default scope "all accounts, all dates" (TAG-05).
5. **Payees:** list with usage counts and last-used category, rename, merge A → B (with confirmation), archive/restore.
6. **Schedules:** **Needs approval** queue (with nav badge count, oldest first, Approve / Edit & approve / Skip), active/paused templates, Upcoming list (default 30 days) with shifted dates and missing-calendar warnings.
7. **Reports:** monthly activity, category summary, tag summary — custom date range + presets and tag Any/All filter on every report; tables first; each total clickable to its contributing lines (RPT-06); transfer/opening/adjustment exclusion stated on the page, with Adjustments shown separately.
8. **Settings:** working-day calendar manager (loaded years, add/edit/remove holidays and 调休 workdays), export, restore (with typed confirmation), password change.

Accessibility baseline (QUAL-01): labeled inputs, full keyboard operability, focus-visible styles, no meaning carried by color alone. All copy comes from `lib/strings/en.ts`.

## 7. Testing strategy

| Layer        | Tool                                                            | Covers                                                                                                                                  |
| ------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Domain units | Vitest                                                          | money parsing, dates, line-based aggregation math, recurrence + Chinese working-day shifting                                            |
| Services     | Vitest + temp-file DBs                                          | all financial rules, split sums, per-line tag queries, transfer atomicity, payee merge, reconcile, schedule approval, failure injection |
| API          | Vitest + supertest-style fetch against the app with isolated DB | validation errors, idempotency replay, 409 stale-edit, reconciled-edit confirmation, auth required                                      |
| E2E          | Playwright                                                      | first-workflow path, split entry, reconcile flow, schedule approval, hosted failure UX, cross-viewport checks                           |
| Migration    | Vitest                                                          | old-version fixtures migrate cleanly                                                                                                    |
| Performance  | script                                                          | seed 50k transactions / 200 tags / 20 accounts; measure report latency                                                                  |

### PRD §10 mapping

Shared fixtures A and B are encoded once in `tests/fixtures/prd-section-10.ts` and reused:

| Acceptance check (PRD §10)                                                   | Test home                         |
| ---------------------------------------------------------------------------- | --------------------------------- |
| 1 Tag identity, 2 No substring, 3 Empty selection/Untagged                   | service: tags/queries             |
| 4 Rename/archive, 5 Edit amount, 6 Remove membership, 7 Equal amounts        | service                           |
| 8 Transfer integrity (+ injected failure), 9 Delete transfer, 10 Credit card | service                           |
| 11 Dates (bounds, timezone, invalid/future), 12 History                      | service/API                       |
| 13 Pagination vs totals, drill-down                                          | API                               |
| 14 Export/restore round-trip + reject missing transfer side                  | service: backup                   |
| 15 Cross-device (two viewports, refetch)                                     | Playwright (local), then deployed |
| 16 Save interruption, safe retry, stale-tab rejection                        | API + Playwright                  |
| 17 Auth required, restart persistence, off-VM restore drill                  | deployment checklist (M6)         |
| 18 Split sum, 19 Per-line All, 20 Split atomicity                            | service/API                       |
| 21 Credit account, 22 Payees (case-match, prefill, merge)                    | service                           |
| 23 Reconcile (adjustment, Yes-path, reconciled-edit confirmation)            | service/API                       |
| 24–26 Schedule approval, working-day rules (holidays/调休/month-end), skip   | domain + service/API              |
| 27 v2 export/restore round-trip + reject unbalanced split                    | service: backup                   |

**Proposed performance target** (resolves QUAL-02): at the proposed scale (20 accounts, 200 tags, 50k ordinary transactions), p95 report/API response < 300 ms server-side on the VM's class of hardware; verify at M6, tune indexes if missed.

## 8. Local development

- `pnpm install && pnpm dev` — frontend+backend on localhost against `data/dev.sqlite` (auto-migrated on boot; displays a `DEMO DATA` / `演示数据` badge in the header). No internet or Azure needed once dependencies are installed.
- `pnpm dev:personal` — runs locally against an isolated `data/personal.sqlite` (no demo badge).
- `pnpm seed` — loads PRD §10 fixtures A and B into `data/dev.sqlite` and verifies every expected balance; `pnpm seed:reset` wipes and reseeds. Refuses to run against any `DATABASE_PATH` containing `personal` or `prod` unless `--force` is passed.
- Tests never touch `data/`; they create isolated temp DBs. Production path comes only from env (`DATABASE_PATH`), never defaulted.
- `.env.example` committed (port, DB path, session secret name); real `.env`, `data/`, and backups gitignored.

## 9. Deployment and operations (Azure, planned — nothing provisioned yet)

```text
Browser --HTTPS--> Caddy (TLS, Let's Encrypt) --> Node (systemd, adapter-node)
                                                     |
                                            SQLite on attached persistent disk
                                                     |
                            nightly scripts/backup.ts --> Azure Blob (or chosen destination)
```

- **VM:** small Ubuntu VM (e.g. B2s class is ample). Node LTS + systemd unit with restart-on-failure; journald logs; no transaction contents logged (SEC-01).
- **Storage:** SQLite on a path on persistent storage (attached data disk, documented in the runbook); WAL on; file never served by the web server (STO-08).
- **Backups:** nightly `db.backup()` consistent snapshot → gzip → upload to Azure Blob Storage (candidate; confirm at M6) via managed identity/SAS in env. Retention proposal: keep 14 daily + 8 weekly. Restore drill: download snapshot to a scratch VM/dir, boot app against it, verify fixture totals — scripted so it is repeatable (STO-09).
- **Backups are plaintext SQLite** unless we add encryption-at-rest; Blob container is private, access via VM identity only. Disk-level encryption via Azure default. Application-level encryption stays a separate decision (SEC-03).
- **Updates:** `git pull && pnpm install && pnpm build && systemctl restart`, migrations run at boot; pre-update backup in the runbook.
- **Secrets:** only in VM env files / Caddy config, never in source control. SSH key-only VM access.
- Runbook (`RUNBOOK.md`, written at M6): deploy, update, backup, restore drill, password reset, HTTPS renewal.
- **Future infra evolution (post-launch, M8 — optional):** Keep all `better-sqlite3` access strictly inside `src/lib/server/db/` and `src/lib/server/services/` and prefer standard SQL so that after launch we can either harden the VM setup (Docker + Litestream continuous WAL replication to Azure Blob) or migrate to **Azure Container Apps + Azure Database for PostgreSQL** (using M5's versioned export/restore for data migration) without touching the UI or domain layers.

## 10. Milestones

Outcome-based; each has a verifiable check. Durations are indicative for part-time solo work, not commitments.

| #      | Milestone                                                | Scope                                                                                                                                                                                                                                                                         | Exit check (how we verify)                                                                                                               | Est. |
| ------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| **M0** | Foundations (**done, updated for v2**)                   | Scaffold, tooling, v2 DB schema, domain modules, fixtures A + B                                                                                                                                                                                                               | `pnpm dev` boots against migrated dev DB; `pnpm test` green; `pnpm seed:reset` verifies fixtures A + B; lint+typecheck in CI             | done |
| **M1** | **First workflow end-to-end** (**done**)                 | Cash/credit account create, single-line transaction entry, inline tag create/assign, tag view with totals, persistence                                                                                                                                                        | Playwright: create account → record purchase → tag it → open tag totals → reload → all values persist; purchase/refund math automated    | done |
| **M2** | Core ledger, splits, payees & transfers (**done**)       | Split transactions with per-line categories & tags, managed payees (autocomplete, prefill, rename, merge), atomic transfers, edit/delete, Any/All + Untagged, bulk tagging, categories, idempotent saves, stale-edit 409                                                      | Acceptance checks **1–12** and **18–22** green as automated tests + Playwright E2E                                                       | done |
| **M3** | Reports, daily UX & reconciliation (**done**)            | Overview/monthly/category/tag reports with custom date & tag filters, drill-down, cursor pagination, cleared/reconciled states, "Is your current balance ¥X?" reconcile flow, Simplified Chinese default UI + EN switcher                                                     | Acceptance checks **13** and **23** green; fixtures A + B summary rows match verbatim; Playwright E2E green                              | done |
| **M4** | Scheduled transactions & working-day calendar (**done**) | Pure recurrence + Chinese working-day domain module, calendar manager UI, schedule templates, Needs-approval queue (approve/edit/skip), greyed upcoming items in register                                                                                                     | Acceptance checks **24–26** green as automated tests + Playwright E2E                                                                    | done |
| **M5** | Recovery (**done**)                                      | Versioned full export (including splits, payees, schedules, calendar, reconciliations), validated replace-restore with safety backup, migration tests                                                                                                                         | Acceptance checks **14** and **27** green, including rejection of a missing transfer side and an unbalanced split + Playwright E2E       | done |
| **M6** | Production readiness (**done**)                          | Auth (argon2id, HttpOnly sessions, rate limit, `/login`, `reset-password`), backup/restore-drill scripts, 50k-row perf benchmark + indexes (all p95 < 110 ms), `RUNBOOK.md`                                                                                                   | Local prod-build smoke test, restore drill, 50k benchmark, 146 unit + 6 E2E tests green; live HTTPS `/api/health` + `401` guard verified | done |
| **M7** | Launch (**current**)                                     | Owner validation on live Azure instance (checks **15–17**: cross-device refresh, restart persistence, PITR/JSON restore drill), optional custom domain, migrate real data                                                                                                     | Owner signs off on live instance → daily real-data use                                                                                   | —    |
| **M8** | Managed PostgreSQL + Container Apps (**done, deployed**) | Unified async `DbClient` (`pg.Pool` when `DATABASE_URL` is set, local SQLite when `DATABASE_PATH` is used), `migrations/pg/0001_init.sql`, all 13 services & 59 routes converted to async portable SQL, `Dockerfile`, `docker-compose.yml`, deployed live in Azure `eastasia` | Live at Azure Container Apps + PostgreSQL Flexible Server (`Standard_B1ms`, 14d PITR); 146 unit + 6 E2E tests green                      | done |

Checkpoint rule: we stop and demo at each milestone exit check rather than accumulating unverified work. If a milestone misses its check, fix before moving on — do not parallel-track later milestones on an unverified base.

### Suggested order notes

- M1 deliberately precedes splits/transfers/schedules: the entry → tag → total path is the product's core and de-risks the whole stack early, on top of the v2 line-based schema so nothing has to be migrated later.
- M2 completes the core transaction model (splits, payees, transfers) before reports (M3) and schedules (M4), because schedules mirror the transaction + line + payee model.
- Auth lands at M6 (local dev stays unauthenticated), but the API design in §5 already assumes the auth/CSRF boundary so M6 is additive, not a retrofit.
- M5 before M6 so every deployment test starts from a recoverable state.

## 11. Remaining open decisions (with deadlines)

| Item                                    | Needed by                                   | Recommendation if no preference                                                            |
| --------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Bundled Chinese holiday calendar years  | M4                                          | Bundle current + next year once State Council notice is published; verify first            |
| Owner's 2–3 real tag examples           | M3 (seed realism)                           | Optional                                                                                   |
| Backup destination, retention, schedule | M6                                          | Azure Blob, private container, nightly, 14 daily + 8 weekly                                |
| Domain name                             | M6 (HTTPS)                                  | Any cheap registrar; Caddy handles certs                                                   |
| Browser test matrix                     | M6                                          | Latest Chrome/Edge, Firefox, Safari; iOS Safari + Android Chrome at phone widths           |
| VM size/OS image                        | M6                                          | Ubuntu LTS, B2s or equivalent                                                              |
| Application-level backup encryption     | M6 (can defer past launch only consciously) | Default: private Blob only; revisit if threat model changes                                |
| Post-launch infra evolution             | M8 (optional, post-launch)                  | Re-evaluate after real usage: VM + Docker/Litestream vs. Container Apps + Azure PostgreSQL |

## 12. Scope guardrails (restated from PRD §9 / CONTEXT §7)

No budgeting, bank connections, CSV/Actual imports, weighted tag splits within a single line, auto-approved schedules, multi-currency, offline writes, native apps, report builders, or charts-before-tables without an explicit scope revision. If a deferred item looks launch-critical, update the PRD first, then this plan.
