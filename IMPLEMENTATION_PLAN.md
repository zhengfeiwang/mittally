# Personal Finance Tracker — Technical Implementation Plan

**Status:** v1.0 — Plan for owner review. Based on `PERSONAL_FINANCE_PRD.md` v1.0 and `PERSONAL_FINANCE_CONTEXT.md`. Nothing in this document scaffolds code, installs dependencies, or provisions infrastructure.

**How to read:** Items under **Decided** were chosen by the owner (in the PRD or during planning). Items under **Recommended** are engineering defaults that resolve PRD Section 12 open items; flag anything you want changed before the corresponding milestone starts.

## 1. Decisions locked by this plan

| Item         | Decision                                                                                                                                                       | Source              |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Stack        | SvelteKit (TypeScript, Node runtime) + SQLite via `better-sqlite3`; single project                                                                             | Owner, 2026-09-21   |
| UI language  | English for v1; all user-facing strings routed through a typed strings module so Chinese can be added later without refactoring                                | Owner, 2026-09-21   |
| Timezone     | "Today" and month boundaries use **Asia/Shanghai (UTC+8)**, computed server-side; transaction dates remain calendar dates and never shift with device timezone | Owner, 2026-09-21   |
| Currency     | CNY only, integer fen storage, two decimals                                                                                                                    | PRD §6.1 (approved) |
| Architecture | Server-hosted SQLite, online-only browsers, one backend instance                                                                                               | PRD §9 (approved)   |

### Recommended policies being resolved here (flag if any concern)

These are the PRD's "unsummarized, recommended" edge policies. This plan adopts the PRD defaults:

1. Ordinary entries dated before an account's opening date are rejected until the opening date is adjusted (TXN-07).
2. An archived account must be reopened before its financial entries are edited (ACC-07).
3. Tags with memberships cannot be deleted, only archived; archived tag names stay reserved (TAG-10).
4. Tag edits on either transfer side mirror to the whole pair, once (TAG-07, TRF-03).
5. Restore fully replaces the current dataset after validation, with a safety backup taken first (STO-05).
6. Tag-name normalization: trim, Unicode NFC, case-fold for uniqueness; display name preserves what the user typed (TAG-02).

## 2. Stack and project structure

### Stack with rationale

| Choice          | Recommendation                                                 | Rationale                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework       | **SvelteKit 2 + Svelte 5, TypeScript**                         | One codebase serves UI and API; small server footprint suits a single Azure VM; forms and reactive lists are low-boilerplate for an entry-heavy app.                                                     |
| Server adapter  | `@sveltejs/adapter-node`                                       | Produces a plain Node server to run under systemd on the VM.                                                                                                                                             |
| Database access | **`better-sqlite3`** with hand-written SQL migrations          | Synchronous, single-writer-correct, native `db.backup()` support for consistent snapshots, transactions are trivially atomic. Full SQL control matters for tag/aggregation queries. Avoid a heavier ORM. |
| Validation      | `zod` at the API boundary                                      | One schema per request shape, shared error format.                                                                                                                                                       |
| Auth            | Hand-rolled single-user password + session cookie              | One user; OAuth/Clerk/etc. add vendors without value. See §5.4.                                                                                                                                          |
| Tests           | **Vitest** (domain/service/API) + **Playwright** (browser E2E) | Standard SvelteKit pairing; Playwright covers the agreed browser matrix.                                                                                                                                 |
| Money/dates     | Own small modules (`money.ts`, `dates.ts`)                     | Integer-fen math without floats; `Intl` with explicit `timeZone: 'Asia/Shanghai'` for "today". No date library dependency needed.                                                                        |
| Package manager | `pnpm`                                                         | Fast, strict; lockfile committed.                                                                                                                                                                        |

### Project layout

```text
personal-finance/
├── migrations/               # numbered SQL files, applied in order
├── src/
│   ├── lib/
│   │   ├── server/
│   │   │   ├── db/           # connection, migration runner, backup
│   │   │   ├── domain/       # money.ts, dates.ts, activity.ts (pure, no I/O)
│   │   │   ├── services/     # accounts, transactions, transfers, tags,
│   │   │   │                 # categories, reports, export/restore
│   │   │   └── auth/         # password, sessions
│   │   ├── strings/          # en.ts typed dictionary (i18n seam)
│   │   └── types.ts
│   ├── routes/
│   │   ├── api/...           # +server.ts JSON endpoints (thin: parse → service → respond)
│   │   └── (app)/...         # pages: register, accounts, tags, reports, settings
├── scripts/
│   ├── seed.ts               # synthetic dev dataset (PRD §10 fixture + extras)
│   ├── backup.ts             # consistent snapshot (+ optional Blob upload)
│   └── reset-password.ts     # owner recovery on the server
├── tests/
│   ├── unit/                 # domain + service tests (Vitest)
│   ├── api/                  # endpoint tests against isolated DBs
│   └── e2e/                  # Playwright
└── data/                     # gitignored local SQLite files
```

Layering rule (from PRD §3, lesson A1): `domain` has no I/O; `services` take a DB handle and contain all financial rules; `routes/api` contains no financial logic; pages call the API. There is exactly one financial implementation used by dev, tests, and production.

## 3. Data layer

### Schema (migration 001)

IDs are `TEXT` UUIDs — stable identities that survive export/restore and let acceptance check 14 compare IDs directly.

```sql
settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)
-- rows: currency_code='CNY', minor_unit='2', schema_version

accounts(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_normalized TEXT NOT NULL UNIQUE,
         type TEXT NOT NULL CHECK (type IN ('bank','cash','credit_card','other')),
         archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)

categories(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_normalized TEXT NOT NULL UNIQUE,
           archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)

tags(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_normalized TEXT NOT NULL UNIQUE,
     archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)

transactions(id TEXT PRIMARY KEY,
             account_id TEXT NOT NULL REFERENCES accounts(id),
             date TEXT NOT NULL,                       -- YYYY-MM-DD calendar date
             amount INTEGER NOT NULL,                  -- signed fen, never 0 except unused
             kind TEXT NOT NULL CHECK (kind IN ('ordinary','opening_balance','transfer')),
             category_id TEXT REFERENCES categories(id),        -- ordinary only
             payee TEXT, notes TEXT,
             transfer_id TEXT,                          -- set iff kind='transfer'
             version INTEGER NOT NULL DEFAULT 1,        -- optimistic concurrency
             created_at TEXT NOT NULL, updated_at TEXT NOT NULL)

transaction_tags(transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
                 tag_id TEXT NOT NULL REFERENCES tags(id),
                 PRIMARY KEY (transaction_id, tag_id))

idempotency_keys(key TEXT PRIMARY KEY, response TEXT NOT NULL, created_at TEXT NOT NULL)
```

Indexes: `transactions(account_id, date)`, `transactions(date)`, `transactions(kind)`, `transaction_tags(tag_id, transaction_id)`.

### Invariants enforced in services (verified again on restore)

- Transfer = exactly two `transactions` sharing one `transfer_id`, different accounts, opposite nonzero amounts summing to zero, same date, mirrored notes and tag memberships. Categories are never set on transfers (TRF-04).
- At most one `opening_balance` entry per account; it has no category or tags and is editable only through the opening-balance action (TXN-07).
- Ordinary entries: amount ≠ 0, no `transfer_id`, date ≤ today (Asia/Shanghai), date ≥ account opening date (TXN-01, TXN-07, TXN-08).
- Multi-row writes (transfer pair, transaction + tags, bulk tag ops, restore) run inside `better-sqlite3` `db.transaction(...)` — all-or-nothing (STO-02).
- Foreign keys ON; WAL mode for safe concurrent reads during the single-writer workload.

### Migrations

`migrations/NNNN_name.sql` applied in order by a runner that records `schema_version`. Every migration is tested: load a DB at version N−1 (kept as a fixture), migrate, verify. No ORM auto-migration (STO-06).

## 4. Domain layer (pure, fully unit-tested)

- **`money.ts`:** `parseFen(input) → number | Error` — regex-validated decimal string, ≤ 2 decimals, no float accumulation, range-checked; `formatFen(fen) → "1,234.56"`. Reject `12.345`, `abc`, empty.
- **`dates.ts`:** `todayShanghai()` (via `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })`), strict `YYYY-MM-DD` validation with real-calendar checks, inclusive range containment, month bounds for report defaults.
- **`activity.ts`:** given a matching-set query, compute `{ count, moneyIn, moneyOut, net }` exactly per PRD §6.2: `kind='ordinary'` only, even when the filter selects one account of a transfer pair.

### Tag query semantics (§6.4)

- One tag = membership by ID (`EXISTS` on `transaction_tags`).
- **Any:** `EXISTS (… tag_id IN selected)`; **All:** one join per semantics `COUNT(DISTINCT matched tag) = N`; implemented as a grouped subquery, not N string matches.
- Dedupe by transaction ID — the outer query selects from `transactions`, never sums over tag joins.
- Untagged = `NOT EXISTS (transaction_tags …)`; mutually exclusive with selected tags (TAG-06).
- No name/note substring matching anywhere in tag logic (acceptance checks 1–2).

### Balances

`balance(account, D) = SUM(amount) over all entries of the account with date ≤ D`. Combined tracked balance sums across accounts **including archived**; the UI labels this scope (ACC-06). Balances include openings and transfers; filtered activity sums are labeled differently (§6.2).

## 5. API design

JSON REST-style endpoints under `/api`, thin handlers over services. All mutations require auth and the CSRF header (§5.4).

### Endpoints

| Area         | Endpoints                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auth         | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`                                                                                                            |
| Accounts     | `GET/POST /api/accounts`, `PATCH/DELETE /api/accounts/:id`, `POST /api/accounts/:id/archive`, `POST /api/accounts/:id/restore`, `PUT /api/accounts/:id/opening-balance`        |
| Transactions | `GET /api/transactions` (filters: date range, accounts, category, tags+mode, untagged, direction, q, page), `POST /api/transactions`, `GET/PATCH/DELETE /api/transactions/:id` |
| Transfers    | `POST /api/transfers`, `PATCH/DELETE /api/transfers/:transferId` (transfer-level ops only, TRF-03)                                                                             |
| Categories   | `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`, archive/restore                                                                                                |
| Tags         | `GET/POST /api/tags`, `PATCH/DELETE /api/tags/:id`, archive/restore, `POST /api/tags/bulk` `{ transactionIds, addTagIds, removeTagIds }`                                       |
| Reports      | `GET /api/reports/overview`, `GET /api/reports/monthly`, `GET /api/reports/categories`, `GET /api/reports/tags` (all accept the shared filter params)                          |
| Recovery     | `GET /api/export` (versioned full JSON), `POST /api/restore`                                                                                                                   |

### Contracts and failure behavior

- **Error shape:** `{ "error": { "code": "VALIDATION" | "CONFLICT" | "NOT_FOUND" | "UNAUTHENTICATED" | …, "message": string, "fieldErrors": {…}? } }`. Forms render `fieldErrors` without discarding input (TXN-05).
- **Idempotent creates:** the client generates one UUID (`Idempotency-Key` header) per logical form submission; retries resend the same key. The server stores key → response and replays it instead of double-writing (acceptance check 16).
- **Stale-edit guard:** `GET` returns each record's `version`; `PATCH` must send `If-Version`. Mismatch → `409 CONFLICT` with the current record so the user can review, never silent overwrite (PRD §9 guardrail).
- **Pagination:** cursor-based on `(date, id)` — the register's deterministic tie order (TXN-03). Summary endpoints always aggregate the full matching set independent of paging (RPT-06).

### Auth (recommended design — PRD §12 open item)

- Single owner account. Password hashed with **argon2id**, hash stored server-side (settings table or env-mounted file, never in source control).
- Session: random 256-bit token, HttpOnly + SameSite=Lax cookie, `Secure` in production, 30-day rolling expiry, sessions table for revocation.
- CSRF: SameSite=Lax plus required custom header (`X-Requested-With: fetch`) on mutations.
- Login rate-limited (simple in-memory counter, e.g. 10 failures → 15 min lockout).
- Recovery: `pnpm reset-password` run over SSH on the VM. No email flow for one user.
- HTTPS terminates at Caddy on the VM (automatic Let's Encrypt renewal).

## 6. Frontend design (Svelte)

Pages (all responsive, phone-first forms):

1. **Register** (home): all-account transaction list, filter bar (date range, accounts, category, tags with Any/All toggle, Untagged, direction, text search), active-filter chips with reset (RPT-07), bulk-select mode with selection count and Add/Remove Tags actions (TAG-07).
2. **Entry form** (new/edit transaction or transfer): account picker (active accounts only), date defaulting to today, money-in/out segmented control, amount field (decimal string input, never float), optional payee/category/tag/notes; tag field offers existing tags + inline creation with "select existing" on case-insensitive match (TAG-01/02). Save disabled while pending; server errors keep all input.
3. **Accounts:** list with balances and combined tracked balance (labeled as including archived), create/rename/archive/restore, opening-balance action, register per account.
4. **Tags:** list with per-tag totals, rename/archive/restore, click-through to filtered register with visible default scope "all accounts, all dates" (TAG-05).
5. **Reports:** monthly activity, category summary, tag summary — tables first, each total clickable to its contributing entries (RPT-06); transfer/opening exclusion stated on the page.
6. **Settings:** export, restore (with typed confirmation), password change.

Accessibility baseline (QUAL-01): labeled inputs, full keyboard operability, focus-visible styles, no meaning carried by color alone. All copy comes from `lib/strings/en.ts`.

## 7. Testing strategy

| Layer        | Tool                                                            | Covers                                                                                                                           |
| ------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Domain units | Vitest                                                          | money parsing, dates, aggregation math                                                                                           |
| Services     | Vitest + temp-file DBs                                          | all financial rules, invariants, transfer atomicity, failure injection (e.g., throw between pair writes → neither side persists) |
| API          | Vitest + supertest-style fetch against the app with isolated DB | validation errors, idempotency replay, 409 stale-edit, auth required                                                             |
| E2E          | Playwright                                                      | first-workflow path, hosted failure UX, cross-viewport checks                                                                    |
| Migration    | Vitest                                                          | old-version fixtures migrate cleanly                                                                                             |
| Performance  | script                                                          | seed 50k transactions / 200 tags / 20 accounts; measure report latency                                                           |

### PRD §10 mapping

The shared fixture is encoded once as `tests/fixtures/prd-section-10.ts` and reused:

| Acceptance check (PRD §10)                                               | Test home                         |
| ------------------------------------------------------------------------ | --------------------------------- |
| 1 Tag identity, 2 No substring, 3 Empty selection/Untagged               | service: tags/queries             |
| 4 Rename/archive, 5 Edit amount, 6 Remove membership, 7 Equal amounts    | service                           |
| 8 Transfer integrity (+ injected persistence failure), 9 Delete transfer | service                           |
| 10 Credit card, 11 Dates (bounds, timezone, invalid/future), 12 History  | service/API                       |
| 13 Pagination vs totals, drill-down                                      | API                               |
| 14 Export/restore round-trip + reject missing transfer side              | service: backup                   |
| 15 Cross-device (two viewports, refetch)                                 | Playwright (local), then deployed |
| 16 Save interruption, safe retry, stale-tab rejection                    | API + Playwright                  |
| 17 Auth required, restart persistence, off-VM restore drill              | deployment checklist (M5)         |

The fixture's expected numbers (balances 1,130.00 / 400.00 / 1,530.00 and the six summary rows) are asserted verbatim.

**Proposed performance target** (resolves QUAL-02): at the proposed scale (20 accounts, 200 tags, 50k ordinary transactions), p95 report/API response < 300 ms server-side on the VM's class of hardware; verify at M5, tune indexes if missed.

## 8. Local development

- `pnpm install && pnpm dev` — frontend+backend on localhost against `data/dev.sqlite` (auto-migrated on boot). No internet or Azure needed once dependencies are installed.
- `pnpm seed` — loads the PRD §10 fixture plus extra synthetic accounts/tags into the dev DB; `pnpm seed:reset` wipes and reseeds.
- Tests never touch `data/`; they create isolated temp DBs. Production path comes only from env (`DATABASE_PATH`), never defaulted.
- `.env.example` committed (port, DB path, session secret name); real `.env`, `data/`, and backups gitignored.
- Owner's real tag examples (2–3) would improve seed realism — optional, not blocking.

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
- **Backups:** nightly `db.backup()` consistent snapshot → gzip → upload to Azure Blob Storage (candidate; confirm at M5) via managed identity/SAS in env. Retention proposal: keep 14 daily + 8 weekly. Restore drill: download snapshot to a scratch VM/dir, boot app against it, verify fixture totals — scripted so it is repeatable (STO-09).
- **Backups are plaintext SQLite** unless we add encryption-at-rest; Blob container is private, access via VM identity only. Disk-level encryption via Azure default. Application-level encryption stays a separate decision (SEC-03).
- **Updates:** `git pull && pnpm install && pnpm build && systemctl restart`, migrations run at boot; pre-update backup in the runbook.
- **Secrets:** only in VM env files / Caddy config, never in source control. SSH key-only VM access.
- Runbook (`RUNBOOK.md`, written at M5): deploy, update, backup, restore drill, password reset, HTTPS renewal.

## 10. Milestones

Outcome-based; each has a verifiable check. Durations are indicative for part-time solo work, not commitments.

| #      | Milestone                                      | Scope                                                                                                                                                            | Exit check (how we verify)                                                                                                                                        | Est.    |
| ------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| **M0** | Foundations                                    | Scaffold, tooling, DB layer, domain modules                                                                                                                      | `pnpm dev` boots against migrated dev DB; `pnpm test` green on money/date/aggregation units; `pnpm seed` loads §10 fixture; lint+typecheck in CI (GitHub Actions) | ~1 wk   |
| **M1** | **First workflow end-to-end** (PRD priority 1) | Accounts create, transaction entry, inline tag create/assign, tag view with totals, persistence                                                                  | Playwright: create account → record purchase → tag it → open tag totals → reload → all values persist; purchase/refund math automated                             | ~2 wk   |
| **M2** | Financial correctness                          | Transfers (atomic CRUD), edit/delete, Any/All + Untagged, bulk tagging, rename/archive, categories, opening-balance correction, idempotent saves, stale-edit 409 | Acceptance checks **1–12** green as automated tests                                                                                                               | ~3–4 wk |
| **M3** | Reports and daily UX                           | Overview/monthly/category/tag reports, drill-down, filters/search, pagination, empty states, responsive + keyboard pass                                          | Acceptance check **13** green; manual walkthrough at phone/tablet/desktop widths; fixture summary rows match exactly                                              | ~2 wk   |
| **M4** | Recovery                                       | Versioned export, validated replace-restore with safety backup, migration tests                                                                                  | Acceptance check **14** green, including rejection of a backup with a missing transfer side                                                                       | ~1–2 wk |
| **M5** | Production readiness                           | Auth, HTTPS, Azure VM deploy, off-VM backups + scripted restore drill, perf at 50k rows, browser matrix, runbook                                                 | Acceptance checks **15–17** verified on the deployed instance with synthetic data; restore drill run once end-to-end                                              | ~2–3 wk |
| **M6** | Launch                                         | Owner validation with representative real transactions                                                                                                           | Owner signs off on sample data → migrate to real-data use. (M5's protections are prerequisites, per PRD §1 priorities)                                            | —       |

Checkpoint rule: we stop and demo at each milestone exit check rather than accumulating unverified work. If a milestone misses its check, fix before moving on — do not parallel-track later milestones on an unverified base.

### Suggested order notes

- M1 deliberately precedes transfers/categories: the entry → tag → total path is the product's core and de-risks the whole stack early.
- Auth lands at M5 (local dev stays unauthenticated), but the API design in §5 already assumes the auth/CSRF boundary so M5 is additive, not a retrofit.
- M4 before M5 so every deployment test starts from a recoverable state.

## 11. Remaining open decisions (with deadlines)

| Item                                    | Needed by                                   | Recommendation if no preference                                                  |
| --------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| Backup destination, retention, schedule | M5                                          | Azure Blob, private container, nightly, 14 daily + 8 weekly                      |
| Domain name                             | M5 (HTTPS)                                  | Any cheap registrar; Caddy handles certs                                         |
| Browser test matrix                     | M5                                          | Latest Chrome/Edge, Firefox, Safari; iOS Safari + Android Chrome at phone widths |
| Owner's 2–3 real tag examples           | M3 (seed realism)                           | Optional                                                                         |
| VM size/OS image                        | M5                                          | Ubuntu LTS, B2s or equivalent                                                    |
| Application-level backup encryption     | M5 (can defer past launch only consciously) | Default: private Blob only; revisit if threat model changes                      |

## 12. Scope guardrails (restated from PRD §9 / CONTEXT §7)

No budgeting, imports, splits, multi-currency, pending/scheduled entries, offline writes, native apps, report builders, or charts-before-tables without an explicit scope revision. If a deferred item looks launch-critical, we update the PRD first, then this plan.
