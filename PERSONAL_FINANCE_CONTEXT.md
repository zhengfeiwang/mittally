# Personal Finance App — Project Context and Handoff

**Handoff baseline:** `PERSONAL_FINANCE_PRD.md` v2.0 (updated 2026-12-03).

**Current phase:** Milestones **M0–M6 & M8 complete** — **Cloud deployment is currently offline** (all Azure resources in `rg-mittally` were deleted on 2026-12-31 to avoid ongoing fees while addressing usability issues locally). Local development continues via `pnpm dev` / `pnpm dev:personal` (SQLite). Ready to re-provision per [`RUNBOOK.md`](RUNBOOK.md) once local polish is complete.

This document preserves the context of the owner's planning conversation so development can continue in a new repository without access to that conversation or the Actual Budget checkout.

## 1. How to Use This Handoff

Copy these two files into the new repository, keeping them together:

- **`PERSONAL_FINANCE_CONTEXT.md`** — this handoff: background, decisions, working preferences, and next steps.
- **[`PERSONAL_FINANCE_PRD.md`](PERSONAL_FINANCE_PRD.md)** — the detailed product baseline, requirements, proposed model, acceptance examples, and implementation checklist.

Read this document first, then the PRD. The PRD is the product source of truth; this handoff is a summary, not a second independent specification. Update both when an agreed decision changes. If their requirements conflict, flag the discrepancy rather than guessing.

The new app belongs in its **own repository**, not inside Actual's workspaces. Do not assume Actual's tooling, package versions, agent instructions, release process, or monorepo structure applies to the new project. Follow the new repository's own instructions.

### Reference-link portability

The PRD was written inside Actual. Its `packages/...` links, particularly Appendix A, refer to files in **Actual's repository**, not files that should exist in the new app. Those links will not resolve after copying the PRD alone; this does not mean the new app is missing dependencies.

For additional research, use <https://github.com/actualbudget/actual>. The source-review baseline was checkout `4a7ba9687`; verify behavior against that revision when reproducing the research. Current upstream code may differ. The app does not need a copy of Actual to run.

## 2. Why This App Exists

The owner wants a small personal app to record transactions in different accounts and calculate useful totals. Actual Budget was studied because it solves many related financial problems, but its full budgeting and synchronization system is more than the owner needs.

The two most important daily tasks are:

1. **Record purchases and income.**
2. **Tag related transactions across accounts and inspect their totals.**

Categories, transfers, and reports support those tasks. This is not intended to become an envelope-budgeting app, accounting suite, or bank replacement.

The chosen direction is **a standalone app informed by Actual**, not a fork, a stripped-down Actual UI, or an extraction of `loot-core`.

## 3. Approved Product Decisions

The owner reviewed concise explanations in conversation rather than reading the PRD line by line. These summarized decisions are approved:

| Area                  | Decision                                                                                                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audience              | One person and one financial dataset. One user may use several devices.                                                                                                                                                                      |
| Currency              | **CNY only**, with two decimal places.                                                                                                                                                                                                       |
| Entry source          | Manual entry in v1.                                                                                                                                                                                                                          |
| Platform              | Responsive web on phones, tablets, and desktop browsers. Native applications are not required for v1.                                                                                                                                        |
| Connectivity          | Online-only access is acceptable. No offline data access or queued offline writes required.                                                                                                                                                  |
| Storage/hosting       | Managed **Azure Database for PostgreSQL Flexible Server** (`Standard_B1ms`, 14-day automatic backups + PITR) + **Azure Container Apps** (updated from initial VM+SQLite plan by pulling M8 forward). Local dev still uses zero-setup SQLite. |
| Local development     | Run frontend and backend locally with a separate local SQLite file and sample data. No Azure dependency for routine development/debugging.                                                                                                   |
| Accounts              | Cash class ("direct envelope": wallet, debit card, savings, digital wallet) and Credit class ("deferred payment pool": credit card). Name, opening date/balance, calculated current balance, archiving without losing history.               |
| Categories            | Optional flat list per transaction line, separate from tags. No category groups or budgets (keep budget-friendly for later).                                                                                                                 |
| Payees                | Managed list with autocomplete, last-used category prefill, rename, merge, and archive.                                                                                                                                                      |
| Transactions          | Required account, date, amount, and money-in/out direction. Optional payee, notes, and 1+ lines (each with optional category and tags).                                                                                                      |
| Dates and corrections | Default to today; allow past entries. Edit entries and confirm deletion. Cleared/reconciled states + reconcile-and-adjust flow.                                                                                                              |
| Scheduling            | Recurring templates with a YNAB-style **Needs approval** queue; optional shift to previous/next Chinese working day (weekends, public holidays, 调休). No auto-approval or future-dated entries.                                             |
| Transfers             | Enter once; create linked entries in both accounts (unsplit). Editing/deleting a transfer updates both sides.                                                                                                                                |
| Reports               | Account balances, monthly activity, category totals, and tag totals with custom dates and tags. Tables first; charts are not a launch dependency.                                                                                            |
| Protection            | Login, HTTPS, full export/restore, and automated backups outside the VM.                                                                                                                                                                     |

### Approved tag experience

- Use a dedicated Tags field with existing-tag selection and inline creation.
- Assign multiple tags independently of the optional category and notes.
- `Vacation` and `vacation` identify the same tag. Spaces in names are allowed.
- Typing a hashtag in notes is not a tag assignment; notes and tags are separate.
- Clicking a tag shows matching transactions and totals, initially across all accounts and dates, with account/date filters available.
- Support **Any** selected tag and **All** selected tags.
- Renaming preserves assignments.
- Archiving removes a tag from new-assignment suggestions but preserves historical visibility and search.
- Bulk add/remove tags on selected transactions.
- Tags label the **whole line**, not a portion of a line's amount (v2: split transactions carry tags per line; reports count matching lines and also show distinct transaction count).

### Approval boundary

The PRD's feature scope is approved. Not every detailed constraint was independently reviewed. Examples of remaining recommended policies include blocking entries before an opening date, requiring an archived account to be reopened before editing, used-tag deletion restrictions, and how transfer tags are propagated.

Do not claim those policies were explicitly requested by the owner. Resolve technical details in the implementation plan and surface material workflow restrictions for targeted clarification. Do not reopen settled scope or require another exhaustive approval round.

## 4. Financial Rules to Preserve

### Amounts and balances

- Store amounts as **integer fen**: CNY 12.34 → 1234. Parse decimal input without floating-point accumulation; reject excess precision and unsupported ranges.
- Positive amounts increase an account's signed balance; negative amounts decrease it. This also works for credit-card liabilities.
- Calculate account balances from entries, including opening balances and transfers, up to the relevant date. Do not maintain a separate freely editable current balance.
- An opening balance is a specially identified dated entry, not ordinary income.
- Store transaction dates as calendar dates (`YYYY-MM-DD`), separate from creation/update timestamps. Do not shift those dates with timezone conversions.

### Activity summaries

Select a unique set of matching ordinary transactions. Exclude opening entries and transfers, including when filtering to just one account of a transfer pair.

```text
money in   = sum of positive amounts
money out  = absolute value of sum of negative amounts
signed net = money in - money out
count      = number of matching ordinary transactions
```

A purchase of CNY 100 and a refund of CNY 20 with the same tag produce:

```text
Money out: CNY 100.00
Money in:  CNY  20.00
Net:      -CNY  80.00
```

Refunds are manually recorded as money in with relevant categories/tags; no separate refund-tracking workflow is required. Specialized reimbursement tracking was not requested; treating reimbursement receipts similarly is a recommended simplification, not an approved status-tracking feature.

Do not call every positive amount “earned income,” or signed net “spending.” Account balances and filtered activity sums are different quantities and need different labels.

### Tags and overlap

- Any(A, B) means union; All(A, B) means intersection.
- Count each matching transaction once in a combined result, even when it has both selected tags.
- Deduplicate by transaction ID, **not amount**. Two equal-price purchases both count.
- A transaction contributes its full amount to each individual tag's report. Individual tag totals therefore are **not additive**.
- Example: a -30 meal tagged both Trip and Reimbursable belongs to both individual reports but contributes only -30, not -60, to their combined Any result.
- Totals must cover the full matching dataset, not just the visible page. Drill-down and aggregate queries must use consistent filters/exclusions.

### Transfers and recovery

- Represent a transfer as linked opposite amounts in different accounts; write/edit/delete the pair atomically.
- A credit-card purchase contributes money out; paying that card from another tracked account is a transfer and must not count as spending again.
- Transaction/tag writes must not leave partial assignments after a failure.
- A full backup includes accounts, entries, categories, tags, memberships, and settings. CSV transactions alone are not sufficient.

The PRD's Section 10 provides a larger acceptance fixture, including overlap, refunds, transfers, and expected account balances. Its arithmetic was checked during planning; these examples have **not** yet been implemented as application tests.

## 5. Approved Architecture and Recommended Model

```text
Production
Phone / tablet / desktop browser
                 ↓ HTTPS
Azure VM: frontend + authenticated backend
                              ↓
                  SQLite on persistent disk
                              ↓
                    Consistent off-VM backups

Development
Browser → local frontend/backend → separate local SQLite
```

The browser talks to application endpoints; only the backend accesses SQLite. Several devices can share the server dataset without a device synchronization engine. Refetching is sufficient initially; real-time push is not required by the baseline.

“Online-only” means the browser needs to reach the backend. With the backend on localhost, core development can work without internet access once dependencies are installed. This is not offline-client functionality.

Use the same financial logic and schema/migrations across development and production, with different configuration and isolated data. Never default development/tests to production storage. Use synthetic data; keep databases, backups, and secrets out of source control.

### Recommended conceptual model — not final SQL

- `Account`: ID, name, descriptive type, archive state.
- `Transaction`: ID, account, calendar date, signed amount, kind, optional category, payee text, notes, transfer linkage.
- `Category`: ID, name, archive state.
- `Tag`: stable ID, display name, normalized unique name, archive state.
- `TransactionTag`: unique transaction/tag membership pair.
- Dataset settings: CNY, precision 2, schema version.

Transaction kinds: ordinary, opening balance, transfer. Report results are derived queries, not separate financial records. A managed Payee entity is unnecessary initially; text is sufficient.

The exact transfer representation, constraints, indexes, migrations, concurrency handling, and API contracts belong in the technical plan.

### Hosting cautions

- Use persistent VM storage, not temporary disks or disposable container filesystems.
- Start with one backend instance; do not share a SQLite file across replicas over a network filesystem.
- Use SQLite-aware consistent backups, not a naive copy of a live database file.
- Backups stored only on the VM do not protect against loss of the VM. Azure Blob Storage is a candidate destination, not a chosen requirement.
- Authentication/authorization, HTTPS, safe secret handling, and tested restore are required before remote real-data use.
- SQLite does not automatically provide encryption. Disk/backup protection and application-level encryption boundaries must be specified.
- Even one user can edit from two tabs. Safe request retries and stale-edit protection are engineering concerns to address, not reasons to build full offline synchronization.

## 6. What We Learned from Actual

The previous agent reviewed Actual's documentation, source models, account/transfer handlers, tag parsing/lifecycle/filtering, report queries, backup code, and relevant existing tests. This was source research, not browser QA or a full audit.

Important findings:

- Actual runs its finance engine and SQLite database locally on the device, with optional server synchronization. **Our server-hosted SQLite design deliberately differs.**
- Actual models transactions with integer amounts, references to accounts/categories/payees, transfer links, and many additional fields for advanced features.
- Actual tags are hashtags encoded in notes. Its separate tags table stores metadata, not explicit transaction memberships. Renaming rewrites note text; deleting managed tag metadata does not remove those hashtags.
- Our dedicated tag relationships deliberately avoid note parsing and make tag identity/aggregation central to the design.
- Actual's transfers interact with special payees, budgeting classifications, rules, schedules, and split transactions. Do not copy that machinery for the simple app.
- Actual's npm API is not a conventional REST finance backend. Its browser build was marked experimental in the reviewed checkout. API reuse is not the selected architecture.

If copying actual source rather than learning from its concepts, verify the applicable license and preserve required notices. No Actual source code has been copied into an app as part of this planning work.

## 7. Scope Guardrails

Do not add these to the baseline without a concrete need and explicit scope revision:

- Envelope budgeting, goals, forecasts, or category groups (may add a budget in the future).
- Bank connections, import matching, or automatic categorization.
- Partial/weighted tag allocations within a single line.
- Multiple currencies or exchange rates.
- Auto-approved schedules, pending entries, or future-dated recorded entries.
- Offline writes, device conflict resolution, or shared/multi-user budgets.
- Native packaging, app-store delivery, or PWA installation as prerequisites.
- General report builders, complex charts, investments, receipts, or tax workflows.

CSV import, Actual/YNAB migration, and specialized reimbursement workflows remain recommended deferrals. Revisit only if actual usage reveals a launch need.

## 8. Owner Working Preferences

- Review important behavior conversationally in small, concrete groups; do not require the owner to read a long specification.
- Use examples with transactions and totals to clarify ambiguity.
- Keep the PRD updated after approvals, distinguishing approved scope from engineering recommendations.
- The owner has already approved the scope summarized here. Do not restart the discovery process or ask again which currency, storage direction, or primary workflows they want.
- Prefer simplicity and a working entry/tagging path over reproducing Actual's feature list.
- Handle ordinary technical details in the implementation plan; ask about genuine product tradeoffs, not every validation rule.

## 9. Current State and Next Action

### Completed

- Source research of Actual and build-versus-reuse recommendation.
- PRD creation and iterative conversational scope review.
- PRD v1.0 consolidation with approved scope and implementation checklist.
- Validation of local source links, document structure, and core fixture arithmetic at the time of consolidation.
- This portable context handoff.

### Not completed

- New app scaffolding or dependency installation.
- Database schema implementation, application endpoints, UI, or automated app tests.
- Authentication setup, Azure provisioning, deployment, or backup automation.

### Completed after this handoff

- **`IMPLEMENTATION_PLAN.md`** (2026-09-21; revised to v2.0 on 2026-12-03; optional M8 post-launch infra upgrade added 2026-12-05) covering stack, schema, backend contracts, tests, local setup, deployment approach, and milestones M0–M8.
- **M0 Foundations** (2026-09-21; updated for v2.0 on 2026-12-03): SvelteKit scaffold, migration runner (`migrations/0001_init.sql`), pure domain modules (`money.ts`, `dates.ts`, `activity.ts`, `names.ts`), PRD §10 seed fixtures A + B, CI workflow.
- **M1 First workflow end-to-end** (2026-12-03): Cash/Credit accounts, single-line transactions, inline tag creation/assignment, tag totals view, and Playwright persistence test.
- **M2 Core ledger, splits, payees & transfers** (2026-12-04): Split transactions with per-line categories & tags, managed payees (autocomplete, last-used category prefill, rename, merge, archive), flat categories, atomic paired transfers, edit/delete with `If-Version` stale-edit `409`, `Idempotency-Key` creates, full register filters (`Any/All`, `Untagged`, search), bulk tagging, and automated acceptance checks **1–12 & 18–22**.
- **M3 Reports, daily UX & reconciliation** (2026-12-06): Portable SQL reports (Overview with separate Adjustments, Monthly, Category, Tag with custom date ranges/presets and drill-down), cleared/reconciled states with one-tap toggle, YNAB-style reconcile flow with adjustment posting, `409 RECONCILED_CONFIRMATION_REQUIRED` guard, cursor pagination with full-set summaries, and automated acceptance checks **13 & 23**.
- **i18n & local workflow** (2026-12-06): Simplified Chinese (`zh`) as default display language with SSR `mittally_locale` cookie and `中文 / EN` header toggle (`src/lib/strings/zh.ts`, `en.ts`); `pnpm dev:personal` for `data/personal.sqlite`, `DEMO DATA` / `演示数据` badge on `data/dev.sqlite`, and seed safety guard.
- **M4 Scheduled transactions & Chinese working-day calendar** (2026-12-07): Pure recurrence + working-day shifting domain (`schedule.ts`), Chinese holiday/调休 calendar manager (`/settings`), schedule templates + YNAB-style Needs-approval queue (`/schedules` + nav badge + Edit & approve + Skip), greyed upcoming rows in Register, and acceptance checks **24–26** + Playwright E2E.
- **M5 Recovery** (2026-12-07): Versioned full JSON export (`/api/export`), full invariant validation + automatic pre-restore safety backup + atomic replace-restore (`/api/restore` + `/settings` typed-confirmation UI), migration upgrade test, and acceptance checks **14 & 27** + Playwright E2E.
- **UI & UX Refinements** (2026-12-07): Account uniqueness relaxed to `(name_normalized, class, type)` with disambiguated dropdown labels (`0002`), optional account notes (`0003`), inline YNAB-style current-balance adjustment (`POST /api/accounts/[id]/adjust-balance`), collapsible Create Account panel, reusable searchable `Combobox` with YNAB-style `+ Create` payee and Transfer-as-Payee (payees listed first, then transfer accounts), direct "Mark as cleared" checkbox on new entries, modern left-sidebar Linear/Mercury light theme, and color-coded `U`/`C`/`R` status pills + legend.
- **M6 Production readiness** (2026-12-07): Single-user `argon2id` password auth (`0004`), 256-bit HttpOnly rolling sessions, 10-failure rate limiting, fail-closed `hooks.server.ts`, `/login`, `/settings` password change, `/api/health`, `scripts/reset-password.ts`, `scripts/backup.ts`, `scripts/restore-drill.ts`, 50k-row benchmark + performance indexes (`0005`, all queries p95 < 110 ms), and `RUNBOOK.md`.
- **M8 Managed PostgreSQL + Azure Container Apps (pulled forward)** (2026-12-07): Unified async `DbClient` (`pg.Pool` when `DATABASE_URL` is set, local SQLite when `DATABASE_PATH` is used), `migrations/pg/0001_init.sql`, all 13 services & 59 routes converted to async portable SQL, `Dockerfile` (Node 24), `docker-compose.yml`, `tests/unit/m8-postgres.spec.ts` (146 unit + 6 E2E tests green), and **deployed live in Azure `eastasia`** (`rg-mittally-prod`: `mittally-pg-2612` + `mittallyacr2612` + `cae-mittally-prod` / `mittally`).

### Immediate next deliverable

Execute **M7 (Launch)** validation on the live Azure Container App:

1. Verify acceptance checks **15–17** on the deployed instance (cross-device refresh on phone + desktop, container restart persistence, and one restore drill / JSON round-trip).
2. Optional: attach a custom domain to Azure Container Apps (free managed TLS), switch ACR to GHCR if wanting to save ~\$5/mo, or bump `min-replicas` to `1` if you want zero cold-start delay.
3. Migrate your local `data/personal.sqlite` via **Settings → Backup & Restore** (JSON export → upload & restore on Azure) and begin real-data daily use.

## 10. Suggested Prompt for the New Repository

> Read PERSONAL_FINANCE_CONTEXT.md and PERSONAL_FINANCE_PRD.md. We are building a small standalone personal transaction tracker, using Actual only as a reference. The approved MVP is responsive web, online-only, one user, CNY, with a small backend and SQLite on an Azure VM; development runs locally. Recording transactions and tagging them are the main workflows. Create IMPLEMENTATION_PLAN.md with a recommended simple stack, schema, backend contracts, tests, local setup, and deployment approach. Preserve approved scope, distinguish recommendations from decisions, and ask only for material missing choices. Do not scaffold the app, install dependencies, or provision infrastructure yet.
