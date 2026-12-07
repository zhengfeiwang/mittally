# Personal Finance Tracker — Product Requirements

**Status:** v2.0 — Approved scope revision (2026-12-03). v2 adds cash/credit account classes, split transactions with per-line tags, managed payees, YNAB-style scheduled transactions with approval and a Chinese working-day calendar, and reconciliation. Approval covers the product behavior summarized in conversation. Detailed engineering rules remain recommendations where not explicitly reviewed; this document is not a claim that every line was individually approved.

**v2 change summary (owner-approved 2026-12-03):**

| Area           | v2 decision                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts       | Two classes. **Cash** ("direct envelope": real money you hold — wallet, debit card, savings, digital wallet). **Credit** ("deferred payment pool": spend now, pay later, refunds can return — credit card for now).                              |
| Splits         | A transaction can be split into lines, each with its own amount, category, and **tags**. Reports aggregate lines.                                                                                                                                |
| Payees         | Managed payee list with autocomplete, last-used category prefill, rename, and merge.                                                                                                                                                             |
| Scheduling     | Recurring templates; due occurrences wait in **Needs approval** (YNAB-like) and never affect balances until approved. Optional shift to the previous/next **working day** using the official Chinese calendar (weekends, public holidays, 调休). |
| Reconciliation | Cleared/reconciled states plus "Is your current balance ¥X?". A mismatch posts a reconciliation adjustment.                                                                                                                                      |
| Budget         | Still none. Design must not block a future budget.                                                                                                                                                                                               |

Recommendations accepted with the revision: tag reports count matching **lines** and also show the distinct transaction count; reconciliation adjustments are **excluded** from activity totals and listed separately; upcoming scheduled occurrences appear greyed in registers but are excluded from balances.

**Purpose:** Define a small personal app for recording transactions across accounts, organizing them with categories and tags, and getting trustworthy totals. Use Actual Budget as a reference without inheriting its full budgeting system.

**Research baseline:** Actual repository checkout `4a7ba9687`. Findings below come from documentation, source code, and existing tests; they are not a browser-based verification of Actual. Source links are relative to this repository.

## 1. Product Summary

> Record where my money moves, mark transactions that belong together, and quickly answer how much those transactions add up to.

The app is a personal transaction tracker, not an envelope-budgeting app, accounting suite, or bank replacement.

Its core areas are:

1. **Accounts:** Where money is held (cash class) or owed (credit class).
2. **Transactions:** Dated changes to an account's balance, optionally split into lines.
3. **Categories:** An optional primary classification per line, such as Food or Transport.
4. **Tags:** Multiple independent labels per line, such as `Trip2026`, `Reimbursable`, or `HomeProject`.
5. **Payees:** A managed list of who was paid or who paid.
6. **Scheduled transactions:** Recurring templates that produce entries only after approval.
7. **Reconciliation:** Confirming an account against its real-world balance.
8. **Reports:** Account balances and summaries derived from transactions, including tag-based totals over custom dates.
9. **Storage and recovery:** Reliable persistence, export, and restore.

### Approved scope at a glance (v2)

| Area                | Approved direction                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose             | Small standalone personal app; Actual is a reference, not a fork. YNAB is a reference for scheduling/reconciliation UX only.                                                |
| User and currency   | One user, one dataset, CNY only, with two-decimal amounts.                                                                                                                  |
| Primary daily tasks | Record purchases/income and tag them across accounts.                                                                                                                       |
| Entry               | Account/date/amount/direction required; payee, notes optional; one or more lines, each with optional category and tags. Edit entries and confirm deletion.                  |
| Accounts            | Cash or Credit class with a descriptive type; opening date/balance, transaction-derived balance, archiving that preserves history.                                          |
| Categories          | Optional flat list on each line; no category groups or budgeting.                                                                                                           |
| Tags                | Dedicated selection/creation, multiple tags per line, case-insensitive names, rename/archive, and bulk add/remove.                                                          |
| Tag queries         | Any/All matching per line across accounts with date/account filters; count each matching line once and show the distinct transaction count.                                 |
| Payees              | Managed list, autocomplete with inline creation, last-used category prefill, rename/merge/archive.                                                                          |
| Transfers           | Enter once; linked entries in both accounts; editing/deleting updates both sides. Exclude transfers from activity totals. Credit-card payments are transfers.               |
| Scheduling          | Recurring ordinary or transfer templates; due occurrences require approval; optional working-day shift using the Chinese official calendar.                                 |
| Reconciliation      | Uncleared/cleared/reconciled states; reconcile flow asks for the real balance and posts an adjustment for any difference.                                                   |
| Reports             | Account balances, monthly activity, category totals, tag totals, with custom date ranges and tags. Money in, money out, and signed net; tables first. Refunds are money in. |
| Platform            | Responsive web for phone, tablet, and desktop browsers; online-only shared dataset. Native apps are not required.                                                           |
| Hosting and storage | Small backend and one SQLite database on an Azure VM.                                                                                                                       |
| Development         | Local frontend/backend with separate sample SQLite data; no Azure dependency for daily development.                                                                         |
| Protection          | Login, HTTPS, complete export/restore, and automated backups outside the VM.                                                                                                |

### Priorities and approval boundary

1. **First working workflow:** Create account → record transaction → assign tag → view its total → reload and verify persistence.
2. **Complete the core:** Splits with per-line tags, payees, transfers, category/monthly summaries, account/tag management, and corrections.
3. **Add v2 workflows:** Reconciliation, then scheduled transactions with the working-day calendar.
4. **Before real-data launch:** Tested recovery, authentication, secure deployment, and off-VM backups. These are launch requirements, not optional polish.

The approved scope above is the product baseline. Sections 5–10 retain detailed defaults, data-model recommendations, and acceptance checks to guide engineering. Unsummarized restrictions—such as preventing entries before an opening date—are recommendations, not separately approved product decisions. Technical planning should resolve them and flag any material change to the owner's workflow. Section 12 lists the remaining planning choices rather than reopening settled scope.

One user does not mean one device: the approved web architecture allows the same person to access the shared dataset from several devices while online.

## 2. Goals and Definition of Success

### Goals

- Make everyday transaction entry straightforward.
- Keep account balances explainable by their underlying transactions.
- Let a tag connect transactions across accounts and categories.
- Show the exact records contributing to every reported total.
- Avoid counting transfers as earnings or spending.
- Keep the product small enough for one person to understand and maintain.
- Make the data recoverable and portable.

### First-version success criteria

- The owner can complete the workflows in Section 4 without using Actual or editing a database.
- All acceptance examples in Section 10 produce exact results.
- Editing an amount, date, account, category, or tag updates affected views without restarting.
- Export followed by restore preserves balances, transaction counts, tag memberships, and totals.
- The app is useful before bank connections, budgets, or advanced charts are added.

## 3. Lessons from Actual and Deliberate Simplifications

| Area             | Observed in Actual                                                                                                                                                    | Direction for this app                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime          | Finance logic runs locally, separate from the UI; synchronization is a separate concern. [A1]                                                                         | Separate UI, financial rules, and storage, but do not reproduce the monorepo or worker architecture unless the chosen platform needs it.            |
| Transactions     | Have an account, integer amount, date, optional category/payee/notes, and additional fields for transfers, splits, imports, reconciliation, and schedules. [A2]       | Keep the basic ledger fields; omit advanced lifecycle fields until there is a requirement.                                                          |
| Accounts         | Include budget classification, closed state, banking metadata, and synchronization state. Balances are queried from transactions. [A3]                                | Keep name, a simple account type, and archive state. Derive balances; omit on/off-budget distinctions and banking metadata.                         |
| Opening balances | Account creation can create a transaction marked `starting_balance_flag`. [A3]                                                                                        | Record a dated opening-balance entry, not a second independently maintained balance. Explicitly exclude it from activity reports.                   |
| Categories       | Refer to category groups and include income classification and budgeting-related fields. [A4]                                                                         | Optional, flat categories without groups, goals, or allocated budgets.                                                                              |
| Transfers        | Use two linked transactions with opposite amounts and special payees referring to accounts. Amount and notes are mirrored; dates can differ. [A5]                     | Use explicit transfer linkage without special payees. One date and one shared tag set for both sides in v1.                                         |
| Tags             | Membership is encoded as hashtags in transaction notes. A separate tags table stores metadata; it is not a transaction-to-tag relation. Tags are case-sensitive. [A6] | Store explicit many-to-many memberships with stable tag IDs. Keep notes independent; use case-insensitive tag-name uniqueness.                      |
| Tag lifecycle    | Renaming rewrites matching hashtags in notes. Deleting managed tag metadata does not remove hashtags from notes. [A6]                                                 | Rename metadata without rewriting notes or memberships. Archive used tags to preserve history.                                                      |
| Tag filtering    | `hasTags` requires all selected tags; `hasAnyTag` requires any. Source and tests demonstrate both. [A7]                                                               | Offer visible Any/All controls with the same set meaning, but query memberships rather than note text.                                              |
| Reports          | Use transaction queries, grouping, date ranges, and filters. Different reports have different account and transfer rules. [A8]                                        | Use one explicit aggregation policy for all v1 activity reports, with clear exclusions. Do not assume every Actual report uses identical semantics. |
| Recovery         | Actual has SQLite-based backups and restoration, separate from synchronization. [A9]                                                                                  | Require full export/restore. Treat multi-device sync as a separate future decision, not as a backup substitute.                                     |

**Key conclusion:** Borrow Actual's ledger concepts and tested financial rules. Do not copy its schema wholesale. Explicit tag relationships are a deliberate departure from Actual, justified by tag reporting being a central use case here.

**v2 note:** The table above reflects the v1 research. v2 brings splits, managed payees, schedules, and reconciliation into scope, so the "omit" directions in the Transactions row no longer apply to those features. We still use our own simpler models (Section 7) rather than Actual's: split lines are explicit child rows rather than parent/child transactions, tags attach to lines, schedules are templates with an approval queue (YNAB-style) rather than Actual's rule-driven schedules, and transfers still do not use special payees.

## 4. Primary User Workflows

**Priority:** W2 (record activity) and W3 (tag across accounts) are the main daily tasks. Setup, filtering, transfers, and recovery support them. These workflow summaries are approved; detailed engineering defaults follow in later sections.

### W1. Set up accounts

Create a Debit Card (cash class) and Savings with opening dates and balances. Optionally create Wallet, Alipay/WeChat (digital wallet), and Credit Card (credit class) accounts. See each balance — credit balances shown as amount owed — and a combined tracked balance.

### W2. Record everyday activity

Choose an account, date, money-in or money-out direction, and amount. Optionally pick or create a payee (its last-used category prefills), and enter a category, notes, and tags. Save and see the entry in the account register.

### W2a. Split a receipt

A CNY 300.00 supermarket receipt becomes two lines: 200.00 Groceries and 100.00 Household tagged `Moving`. The lines must add up to the total before saving. The `Moving` report shows 100.00, not 300.00.

### W3. Track a special purpose across accounts

Create `Trip2026`. Apply it to hotel, meal, and transport transactions, even when they use different accounts or categories. Open the tag and see its contributing transactions and totals.

### W4. Combine tags

Filter `Trip2026` and `Reimbursable`:

- **Any:** Lines belonging to either label.
- **All:** Only lines carrying both labels.

Add an account or date filter without changing the selected tag logic.

### W5. Move money between owned accounts

Enter a transfer once. See a matching withdrawal and deposit in the respective registers. Account balances change; overall tracked balance and ordinary activity totals do not. Paying the credit card from the debit card is a transfer.

### W5a. Approve scheduled transactions

Create a monthly rent schedule on the 1st, shifted to the next working day. When 1 October falls in the National Day holiday, the occurrence is due on the first working day after it. It appears in **Needs approval**; approve it as-is, edit amount/date then approve, or skip it. Nothing reaches the balance until approved.

### W5b. Reconcile an account

Open reconcile on the debit card. The app asks "Is your current balance CNY 1,250.00?" (the cleared balance). Answer yes to lock cleared entries as reconciled, or enter the real balance (e.g. 1,240.00) and accept a -10.00 reconciliation adjustment.

### W6. Correct and recover data

Edit mistakes, rename a tag, archive an unused account, export the dataset, and restore it into an empty app. None of these operations silently breaks historical totals.

## 5. Functional Requirements

**How to read this section:** The feature scope is approved in Section 1. Requirement IDs below make it implementable and testable; unsummarized edge-case policies remain recommended defaults under that approval boundary. Do not treat those policies as grounds for expanding the MVP.

### 5.1 Accounts

- **ACC-01:** Create and rename accounts. Require a nonempty name; prevent case-insensitive duplicate names (after trimming) within the same `(class, type)` so a bank's debit card and credit card can share the bank name, while selectors disambiguate matching names with their account type.
- **ACC-02 (v2):** Every account has a **class** and a descriptive **type**:
  - **Cash** ("direct envelope" — real money you hold): Wallet, Debit Card, Savings, Digital Wallet (Alipay, WeChat Pay), Other.
  - **Credit** ("deferred payment pool" — spend now, pay later, refunds may return): Credit Card, Other. Pay-later products such as Huabei can use Credit/Other later.
  - Class and type do not change amount signs or introduce automatic transactions. Class affects display and grouping only.
- **ACC-03:** Accept an opening date and signed opening balance. A negative credit-class balance represents money owed and is displayed as "Owed CNY X"; a positive balance is displayed as a credit balance.
- **ACC-04:** Show a balance as of today and an account transaction register. A date-filtered activity sum must not be labeled the account balance.
- **ACC-05:** Archive and restore accounts. Archiving is organizational, not a financial closing operation: it creates no transfer and does not zero the balance. Warn when archiving a nonzero balance.
- **ACC-06:** Hide archived accounts from new-entry pickers, but preserve their history. All-account reports and the combined tracked balance include them by default; the UI must disclose this scope.
- **ACC-07:** Allow deletion only for accounts with no transaction entries. Otherwise offer archive. Reopen an archived account before changing its financial entries.

### 5.2 Transactions

**Approved in conversation:** Account, date, amount, and money-in/out direction are required; payee/description, category, tags, and notes are optional. Default to today and allow past entries. Entries can be edited or deleted with deletion confirmation, updating balances/reports. Record refunds as money in with relevant categories/tags, without a separate refund-tracking workflow. V1 covers completed activity only, with no pending status, future dates, or recurring schedules. The owner selected CNY; detailed opening-date restrictions and other unsummarized edge cases remain proposed.

- **TXN-01:** Add, edit, and delete ordinary transactions. Required inputs: account, valid calendar date, direction, and amount greater than zero. Store direction in the signed amount.
- **TXN-02 (v2):** Support an optional payee (Section 5.2b), notes, and one or more lines (Section 5.2a). Each line has an optional category and zero or more tags. Category and tag selection must not be required to save. A non-split transaction is one line and the entry form shows no split UI unless requested.
- **TXN-03:** Offer all-account and single-account registers, sorted by newest date with deterministic ordering for ties.
- **TXN-04:** Support date, account, category, tag, and money-in/money-out filters, plus plain-text search of payee and notes.
- **TXN-05:** Show validation errors without discarding form input. A failed save must not appear successful; repeated submission of the same pending save must not duplicate an entry.
- **TXN-06:** Confirm deletion. Remove deleted records from all balances and reports and remove their tag associations. A recycle bin or general undo system is not required in v1.
- **TXN-07:** Allow editing the opening balance through a clearly identified action. Maintain at most one opening entry per account; zero may be represented by no entry. Prevent ordinary entries dated before the opening date unless the owner first adjusts that date.
- **TXN-08 (v2):** Recorded entries are completed activity: default to today and reject future-dated entries. Future activity exists only as scheduled occurrences (Section 5.7) that are not entries until approved, and approval also requires a date on or before today. No pending status.
- **TXN-09 (v2):** Each entry has a cleared state: Uncleared (default), Cleared, or Reconciled (Section 5.8). Toggling Uncleared/Cleared is a one-tap action in the register and never changes amounts.

### 5.2a Split transactions (v2)

- **SPL-01:** An ordinary transaction has one or more lines. Each line has a nonzero signed amount, optional category, optional memo, and zero or more tags.
- **SPL-02:** Line amounts must sum exactly to the transaction amount. The entry form shows the remaining unassigned amount and blocks saving until it is zero. Lines may have mixed signs (e.g. a purchase line and a cashback line) as long as the total is nonzero.
- **SPL-03:** Lines have a stable order. Adding, removing, or editing lines is part of one atomic transaction save.
- **SPL-04:** Opening-balance, transfer, and reconciliation-adjustment entries have exactly one line and cannot be split. Their lines carry no category.
- **SPL-05:** Registers show one row per transaction with a split indicator; expanding it shows lines. Report drill-downs show matching lines with their parent transaction context.
- **SPL-06:** Converting a split back to a single line requires collapsing to one line; the remaining line keeps the chosen category and the union of tags only if the owner confirms.

### 5.2b Payees (v2)

- **PAY-01:** Maintain a payee list with stable IDs and case-insensitive unique names (same normalization as tags). Payee is optional on ordinary entries and not used on transfers, openings, or adjustments.
- **PAY-02:** The payee field autocompletes existing active payees and allows inline creation; typing an existing name in any case selects it.
- **PAY-03:** Remember the category last used with a payee on a single-line entry; selecting the payee prefills that category on a new entry without overwriting a category the owner already chose.
- **PAY-04:** Rename without changing references. Merge payee A into B reassigns all entries and schedules of A to B, then removes A, atomically and only after confirmation.
- **PAY-05:** Archive hides a payee from suggestions while preserving history; delete only unused payees.
- **PAY-06:** Plain-text search matches payee names and notes.

### 5.3 Transfers

- **TRF-01:** Require two different active accounts, one date, and a positive amount.
- **TRF-02:** Create two linked entries atomically: negative in the source, positive in the destination. Their signed amounts must sum to zero.
- **TRF-03:** Editing or deleting either side opens a transfer-level operation. Amount, date, notes, and tags update together. Changes must succeed on both sides or neither.
- **TRF-04:** Display counterpart account and transfer identity in the register. Categories are not assigned to transfers in v1.
- **TRF-05:** Credit-card payments between tracked accounts are transfers. The purchase is the expense-like outflow; paying the card must not count it again.
- **TRF-06:** A bank fee is a separate ordinary outflow, not an unequal transfer pair.
- **TRF-07:** Allow tags on transfers for finding records, but exclude transfers from tag activity summaries as specified in Section 6.

### 5.4 Categories

- **CAT-01:** Create, rename, archive, and restore flat categories. Prevent duplicate names after trimming and case normalization.
- **CAT-02 (v2):** Each line of an ordinary transaction has at most one category. Show missing categories as Uncategorized. Category totals aggregate lines, so a split receipt contributes to several categories.
- **CAT-03:** Renaming preserves transaction references. Archiving removes a category from new-assignment choices without changing historical entries or totals.
- **CAT-04:** Delete only unused categories. No category groups, budgeting amounts, or automated categorization in v1.

### 5.5 Tags — Core Feature

**Approved in conversation:** Dedicated tag selection with inline creation; multiple tags independent of optional category and notes; case-insensitive names with spaces allowed; opening a tag shows its transactions/totals across all accounts and dates with filters available; renaming preserves assignments; archiving preserves history/search while removing new-assignment suggestions; bulk add/remove on selected transactions. Detailed edge cases not included in that summary, such as deletion restrictions and transfer-pair handling, remain proposed.

**v2 update:** Tags now attach to **lines**, not whole transactions (owner decision 2026-12-03). For a non-split transaction this is indistinguishable from v1.

- **TAG-01:** Create a tag while entering a transaction or from a tag-management view. Store a display name and stable ID; optional description and color can wait until after core functionality.
- **TAG-02:** Use trimmed, case-insensitive unique names: `Trip2026` and `trip2026` refer to the same tag. Preserve display capitalization. Allow internal spaces; reject empty names, control characters, and `#` in names. Exact Unicode normalization is an implementation detail to specify consistently before coding.
- **TAG-03:** Add or remove multiple tags independently of category and notes. Assigning the same tag twice must have no effect after the first assignment.
- **TAG-04:** Editing notes never changes tag membership. Typing `#Trip2026` in notes is ordinary text in v1, not an implicit tag assignment.
- **TAG-05:** Clicking a tag opens a filtered view of matching lines (with parent transaction context) and summary totals. Default to all dates and all accounts; show these defaults visibly.
- **TAG-06 (v2):** Support Any and All for multiple selected tags, evaluated **per line**: All(A, B) matches only a line carrying both. Default to Any. With no tags selected, there is no tag restriction; offer a separate Untagged filter (lines with no tags), mutually exclusive with selected tags.
- **TAG-07 (v2):** Support explicit bulk Add Tags and Remove Tags on selected transactions; the operation applies to every line of each selected transaction. Add preserves unrelated tags; remove affects only chosen tags. Display the selection count. If a selection includes either side of a transfer, apply the tag operation to the whole pair once. Per-line tagging happens in the split editor.
- **TAG-08:** Rename without changing IDs or historical memberships. Reject renaming onto another existing tag; do not silently merge tags.
- **TAG-09:** Archive and restore tags. Archived tags remain visible on existing entries, selectable in historical filters, and included in reports, but are not offered for new assignments. Existing assignments survive unrelated edits.
- **TAG-10:** Delete only unused tags. Used tags must be archived or explicitly removed from transactions first. Archived names remain reserved to avoid ambiguous identities.
- **TAG-11 (v2):** A tag labels the entire amount of the **line** it is on. Different lines of one transaction can carry different tags. Weighted allocations or tagging a portion of a line remain out of scope.

### 5.6 Reports

- **RPT-01:** Account overview: individual balances and combined tracked balance as of today. Avoid calling this complete net worth unless all assets and liabilities are actually tracked.
- **RPT-02:** Monthly activity: money in, money out, and signed net, excluding transfers, opening entries, and reconciliation adjustments. Default to the current month through today.
- **RPT-03:** Category summary: the same measures grouped by category, including Uncategorized. Category charts may initially show gross money out, labeled accordingly.
- **RPT-04 (v2):** Tag summary: matching **line** count, distinct transaction count, money in, money out, and signed net for one or more selected tags. This is a first-class report, not a text-search workaround.
- **RPT-05:** Every activity summary supports inclusive date bounds and account filtering. Filter dimensions combine with AND; selected accounts/categories match any selection within that dimension; tag matching uses its explicit Any/All mode.
- **RPT-06:** Clicking an activity total opens the exact contributing entries using the same filters and exclusions. Totals cover the full matching dataset, not just the visible page.
- **RPT-07:** Empty results show zero totals and a useful empty state. Show active filters and a reset action.
- **RPT-08:** A table with accurate totals is sufficient. Charts and saved report definitions are not prerequisites.
- **RPT-09 (v2):** Every report accepts a custom inclusive date range (with quick presets: this month, last month, this year, last 30 days) and a tag selection with Any/All. Reconciliation adjustments are excluded from activity totals and listed in a separate "Adjustments" row on the overview and per-account views.
- **RPT-10 (v2):** Upcoming scheduled occurrences are never included in balances or activity totals. Registers may show each active schedule's next occurrence greyed out and clearly labeled as scheduled.

### 5.7 Scheduled transactions (v2)

**Approved in conversation:** Approval is required before a scheduled occurrence becomes an entry (YNAB-like). Working-day handling must respect weekends, Chinese public holidays, and swapped working days (调休).

- **SCH-01:** A schedule is a template for an ordinary transaction (account, payee, notes, lines with categories/tags) or a transfer (from/to accounts, amount, notes, tags). Amounts follow the same rules as entries.
- **SCH-02:** Recurrence: once, or every N days/weeks/months/years, from a start date, with an optional end date or end after a count. Monthly recurrences anchored on a day the month lacks (29–31) fall on that month's last day; anchoring on the 31st therefore means "last day of every month".
- **SCH-03:** Occurrence dates are computed from the anchor, not from the previous (possibly shifted) date, so they never drift.
- **SCH-04:** Working-day rule per schedule: **None**, **Previous working day**, or **Next working day**. A working day is a Monday–Friday that is not an official public holiday, or a weekend day officially designated a working day (调休 makeup day).
- **SCH-05:** An occurrence whose (shifted) date is on or before today appears in **Needs approval**, oldest first, with a count badge. The owner can **Approve** (creates the entry with the template values), **Edit and approve** (adjust amount, date ≤ today, lines, tags before creating), or **Skip**. Each action resolves exactly one occurrence and advances the schedule. Approving twice must not create two entries.
- **SCH-06:** Overdue occurrences accumulate; they are never auto-approved or auto-skipped. Approving creates an ordinary entry or transfer pair identical in validity to a manually entered one; the entry records which schedule produced it.
- **SCH-07:** Editing a schedule affects future occurrences only; already-approved entries are unchanged. Pausing or ending a schedule removes its pending occurrences from Needs approval.
- **SCH-08:** Upcoming list: show the next occurrences of active schedules for a selectable window (default 30 days) with their shifted dates.

### 5.7a Working-day calendar (v2)

- **CAL-01:** Chinese public holidays and makeup working days are announced yearly by the State Council and cannot be computed. The app ships a calendar data file per supported year and stores it in the database.
- **CAL-02:** A calendar settings screen lists loaded years and lets the owner add, edit, or remove holiday and makeup-workday dates (e.g. when a new year's notice is published). Owner edits take precedence over bundled data.
- **CAL-03:** If a schedule's occurrence falls in a year without loaded calendar data, the app uses weekends-only rules and shows a visible warning on that occurrence and on the calendar screen.
- **CAL-04:** Bundled data must be checked against the official State Council notice before release; it is never invented or extrapolated.

### 5.8 Reconciliation (v2)

**Approved in conversation:** Support both cleared-state tracking and a simple "what is your actual balance" adjustment.

- **REC-01:** **Cleared balance** = sum of an account's entries marked Cleared or Reconciled. Opening-balance entries are created as Reconciled.
- **REC-02:** Reconcile asks: "Is your current balance CNY X?" where X is the cleared balance. A shortcut "Mark all entries up to today as cleared" supports owners who do not track cleared status day to day.
- **REC-03:** **Yes:** all Cleared entries of that account become Reconciled, atomically.
- **REC-04:** **No:** the owner enters the actual balance. The app shows the difference and offers to (a) go back and clear more entries, or (b) create a **reconciliation adjustment** entry for the difference dated today, marked Reconciled, then reconcile as in REC-03.
- **REC-05:** Adjustments are a distinct entry kind: they affect balances but are excluded from activity, category, and tag totals (RPT-09). They carry no category or tags.
- **REC-06:** Editing amount, date, or account of a Reconciled entry, or deleting it, requires an explicit confirmation warning that it will change a reconciled balance. Cleared state can be reverted to Cleared/Uncleared deliberately.
- **REC-07:** Keep a reconciliation history per account: date, confirmed balance, and adjustment amount (if any).

## 6. Financial and Tag Aggregation Rules

**Review update:** The owner confirmed the conversational summary: a purchase of 100 and refund of 20 show money out 100, money in 20, and signed net -80; transfers are excluded from activity totals; combined tag results count each matching transaction once; tags cover whole transactions. Other written details, such as date validation and currency-change restrictions, have not been individually reviewed. **v2 (2026-12-03):** tags and totals now operate on lines; counts report lines plus distinct transactions; adjustments are excluded like openings.

### 6.1 Money and dates

- **Confirmed currency: CNY (Chinese yuan), with two decimal places.** Store amounts as integer fen: CNY 12.34 is stored as 1234 fen. Parse decimal input without floating-point accumulation and reject more than two decimal places or values outside the supported integer range.
- Initialize the dataset with currency code `CNY` and minor-unit precision `2`; no currency chooser is required for v1. Do not allow simply changing the currency label after financial entries exist. No exchange-rate conversion in v1. Currency selection does not determine the UI language or reporting timezone.
- Positive amounts increase an account's signed balance; negative amounts decrease it. This convention also applies to credit-card accounts.
- Store transaction dates as `YYYY-MM-DD` calendar dates. Creation/update timestamps are separate metadata and do not determine reporting periods.
- Date boundaries are inclusive. Never shift a transaction date because a device's timezone changes.

### 6.2 Balance versus activity

```text
account balance at date D = sum of all account entries dated on or before D
combined tracked balance = sum of those balances across the selected accounts
```

Balances include opening entries, transfers, and reconciliation adjustments. Approved entries only: scheduled occurrences never count. Tag/category filters do not redefine the actual account balance; show a separately labeled filtered activity sum.

**v2: activity aggregates lines.** For an activity report, first select a unique set S of matching **lines** belonging to **ordinary** transactions:

```text
money in          = sum of positive line amounts in S
money out         = absolute value of the sum of negative line amounts in S
signed net        = sum of all line amounts in S = money in - money out
count             = number of lines in S
transaction count = number of distinct parent transactions of lines in S
```

For an unsplit transaction, line and transaction are the same, so v1 results are unchanged. Transfers, opening entries, and reconciliation adjustments are excluded from S, even when only one transfer account is selected. The UI must state this exclusion. Transfer records remain discoverable in the register; when a register contains them, distinguish its “All matching entries” sum from the activity summary and its contributing count. Reconciliation adjustments are summed separately as "Adjustments".

### 6.3 Refunds and reimbursements

Approved for refunds: record them as ordinary positive transactions with the relevant category and tags, without a separate tracking workflow. The same treatment is proposed for reimbursements. Assign the relevant category and tags manually; automatic inheritance from an earlier purchase is not part of the proposed v1.

Example: a tagged purchase of 100 and tagged refund of 20 produce money out 100, money in 20, and signed net -80.

**Do not label all money in as earned income or the signed net as spending.** A trip's inflows may include refunds, while another tag may include salary. Use the unambiguous labels above. Automatic refund linking, net-expense classification, reimbursement status, and tax calculations are deferred unless the owner needs them immediately.

### 6.4 Tag matching and overlap

- One tag matches exact membership by ID, never a substring of a name or note.
- **v2:** Matching is evaluated per line. Any(A, B) is the union of matching lines; All(A, B) is the set of lines carrying both. A transaction whose line 1 has A and line 2 has B does **not** match All(A, B).
- Count each matching line once, regardless of how many selected tags it carries; also report the distinct transaction count.
- Deduplicate by line identity, not amount. Two different purchases (or two lines) of the same amount both count.
- A line with two tags contributes its full amount to each individual tag's report. Consequently, individual tag totals are **not additive**.
- Category totals are additive across categories because each line has at most one category.
- If a multi-row tag comparison is added later, warn about overlap. A combined total must query the union, never add the per-tag totals.
- Changing or archiving a tag never changes account balances. Removing a tag changes membership-based reports only.

## 7. Proposed Conceptual Data Model

This is a product-facing model, not final SQL or a promise of direct compatibility with Actual.

| Entity             | Minimum fields                                                                                                                             | Important constraints                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Dataset settings   | Currency code, minor-unit precision, schema version                                                                                        | CNY with precision 2; financial meaning cannot change by relabeling.                                     |
| Account            | ID, name, class (cash/credit), type, archived                                                                                              | Stable ID; type must belong to its class; opening balance derived from its opening entry.                |
| Transaction        | ID, account ID, date, signed total, kind, optional payee ID, notes, cleared state, optional transfer group ID, optional source schedule ID | Kind is `ordinary`, `opening_balance`, `transfer`, or `adjustment`; valid account required.              |
| TransactionLine    | ID, transaction ID, position, signed amount, optional category ID, memo                                                                    | ≥1 per transaction; amounts sum to the transaction total; only ordinary entries may have >1 or category. |
| LineTag            | Line ID, tag ID                                                                                                                            | Unique pair; both referenced records must exist.                                                         |
| Category           | ID, name, archived                                                                                                                         | Optional line reference; no hierarchy.                                                                   |
| Tag                | ID, display name, normalized name, archived                                                                                                | Unique normalized name, including archived tags.                                                         |
| Payee              | ID, display name, normalized name, last-used category, archived                                                                            | Unique normalized name; optional reference from ordinary entries and schedules.                          |
| Schedule           | ID, kind (ordinary/transfer), account(s), payee, notes, total, recurrence, anchor, end, working-day rule, next occurrence, active          | Template lines/tags mirror Transaction/TransactionLine/LineTag.                                          |
| CalendarDay / Year | Date, day type (holiday/workday), name, source (bundled/owner); loaded years                                                               | Owner edits override bundled data.                                                                       |
| Reconciliation     | ID, account, date, confirmed balance, optional adjustment entry                                                                            | History only; balances are still derived from entries.                                                   |

Supporting creation/update timestamps may be added where useful. Do not preemptively add synchronization clocks, bank identifiers, or budget tables; a future budget would attach to categories and months without changing these entities.

Relations:

```text
Account 1 ─── many Transaction
Transaction 1 ─── many TransactionLine (exactly one unless ordinary)
Category 1 ─── many TransactionLine (optional)
TransactionLine many ─── many Tag, through LineTag
Payee 1 ─── many Transaction / Schedule (optional)
Transfer group ─── exactly two linked Transaction entries
Schedule 1 ─── many Transaction (entries it produced on approval)
```

Additional invariants:

- Ordinary and adjustment entries have no transfer group ID; transfer entries must have one.
- A transfer group has exactly two entries in different accounts with opposite nonzero amounts, the same date, one line each, and mirrored notes/tag memberships.
- Opening and adjustment entries have one line, no category, no tags, and no payee. Openings are editable only through the opening-balance action.
- Reports are computed, not stored as independent financial records. Saved filter/report configuration can be added later.

Actual API compatibility is not part of the selected architecture. If added later, it will require an explicit mapping for Actual's note-based tags, special transfer payees, and dataset lifecycle; the conceptual model above is not directly interchangeable with Actual's schema.

## 8. Storage, Privacy, and Reliability

- **STO-01:** A successful save means data is durably persisted under the chosen platform's storage guarantees, not held only in UI state.
- **STO-02:** Transactions with their lines and tag assignments, transfer pairs, bulk tag edits, payee merges, schedule approvals, and reconciliations must be atomic. Failures must not leave partial relationships, unbalanced splits, or one-sided transfers.
- **STO-03:** Provide a versioned full-dataset export containing settings, accounts, entries, lines, categories, tags, payees, schedules, calendar data, reconciliation history, and relationships. CSV-only transaction export is not a full backup.
- **STO-04:** Restore must validate format/version, IDs, references, amounts, dates, split sums, and transfer invariants before changing current data. Reject invalid or unsupported backups without altering the current dataset.
- **STO-05:** Restore replaces, rather than merges, the current dataset in v1. Require confirmation and a recoverable backup of existing data before replacement. Failed replacement must leave a usable prior dataset.
- **STO-06:** Database upgrades require explicit migrations and recovery protection. Test old-version data against each new migration.
- **STO-07:** Under the approved hosted architecture, explain that the authoritative data lives on the VM, not in the browser. Clearing browser data must not delete server records. Backups on the same VM alone do not protect against VM or disk loss.
- **STO-08:** Store SQLite on persistent VM storage, not a temporary disk or a container's disposable filesystem. Only the backend accesses the database; browsers use authenticated application endpoints. Start with one application instance, not multiple replicas sharing a database file over a network filesystem.
- **STO-09:** Schedule consistent database backups using SQLite's backup facilities or another verified consistent-snapshot procedure, not a naive copy of a live database file. Keep protected copies outside the VM, such as in Azure Blob Storage, and test restoration. Backup destination and retention remain to be chosen.
- **SEC-01:** No bank credentials, advertising, or financial-data telemetry in v1. Do not log full transaction contents by default.
- **SEC-02:** For the approved Azure deployment, authentication, authorization, HTTPS, and protected server-side backups are launch requirements, even for one user. Do not expose the SQLite file through the web server; restrict VM administrative access and keep deployment secrets out of source control.
- **SEC-03:** SQLite is not automatically encrypted. Specify VM/disk protection and whether exported backups are plaintext; application-level encryption remains a separate decision.
- **QUAL-01:** Forms and filters must be keyboard accessible, labeled, and understandable without relying on tag colors.
- **QUAL-02:** Proposed scale target: 20 accounts, 200 tags, and 50,000 ordinary transactions. Set a concrete latency target after choosing a device/platform; before launch, verify filtering and total updates remain responsive on that target.

## 9. Scope and Implementation Direction

### Required (v2)

- Account setup with cash/credit classes, balances, and archiving.
- Manual entry and correction of ordinary transactions, including split lines.
- Opening balances and paired transfers.
- Optional flat categories per line; managed payees.
- Multiple tags per line, Any/All filters, lifecycle management, and bulk assignment/removal.
- Monthly, category, and tag summaries with custom dates and drill-down.
- Scheduled transactions with an approval queue and the Chinese working-day calendar.
- Cleared/reconciled states and the reconcile-with-adjustment flow.
- Durable storage, complete export, and tested restore.
- Responsive web access to the shared backend dataset, with local development support.
- Login, HTTPS, and automated off-VM backups before real-data launch.

### Deferred from the baseline

No feature below should be added without a concrete need and a scope update. Previously unsummarized items remain recommended deferrals, not claims of individual owner review.

- Envelope budgeting, spending limits, goals, and forecasting (a future budget is possible; keep the model budget-friendly).
- Bank connections, transaction import matching, and automatic categorization rules.
- CSV import and Actual/YNAB-data migration, unless existing data makes them necessary for launch.
- Weighted or partial allocation of a single line across tags.
- Auto-approval of scheduled occurrences, pending entries, and future-dated recorded entries.
- Bank-statement file matching during reconciliation.
- Multiple currencies and exchange rates.
- Shared budgets, multiple users, and offline multi-device conflict resolution.
- Investment holdings, asset valuation, receipt attachments, and tax workflows.
- Saved dashboards, a general report builder, and complex charts.

### Approved build direction

**Approved direction: a standalone app informed by Actual.** Keep one project and a small separation between UI, financial operations, query/report logic, and storage. Do not extract internal `loot-core` modules or fork Actual just to remove features.

Revisit this direction only if offline synchronization, bank imports, or Actual compatibility becomes essential. Actual offers an npm API rather than a conventional REST finance backend. This checkout documents a browser build as experimental, with cross-origin isolation requirements. Verify availability and behavior in the intended package release before adopting it. [A10]

### Approved platform: web first, across devices

A responsive web app is the lowest-complexity way to serve phone, tablet, and desktop users with one codebase. It should support modern browsers on Windows, macOS, Linux, iOS, and Android, with a concrete browser test matrix chosen before release. Cross-platform reach still requires touch-friendly forms, small-screen layouts, and browser testing; it is not automatic from using a web framework.

V1 scope and optional future progression:

1. **V1:** Responsive website, usable through a browser on each target device.
2. **Optional later:** Add PWA installation where supported for a home-screen or desktop launcher. Installation does not imply offline data access or offline editing.
3. **Only if needed:** Native mobile or desktop packaging. Wrappers can reuse some web code, but signing, distribution, platform integration, and release testing add work. Do not promise native apps or app-store listings in v1.

### Approved storage and deployment: backend SQLite on Azure

```text
Phone / tablet / desktop browser
               |
             HTTPS
               |
Azure VM: web frontend + authenticated application backend
                                      |
                           SQLite on persistent disk
                                      |
                         Consistent off-VM backups
```

- Use one server-side SQLite database as the source of truth. SQLite is appropriate for a small personal workload and does not require operating a separate database server.
- All financial validation, writes, and report queries go through the backend. Never give browsers direct filesystem access to the database.
- Several devices can access the same dataset online without a device-to-device synchronization engine. Refresh or refetch on navigation/focus is sufficient initially; real-time push updates are not required.
- Even one user may have two tabs open. Proposed guardrail: reject edits based on stale record versions with a reload/review prompt rather than silently overwriting newer changes. Make retries of a submitted operation safe against duplicate writes.
- **Approved: v1 is online-only.** No queued offline writes or guaranteed offline access to financial data are required. If the connection or VM is unavailable, show a clear error, preserve the current form input in the open page where possible, and never claim an unsaved change was saved. This means the browser must reach the application backend; during local development, that backend runs on the same computer and does not require an internet connection for core app operations.
- This deliberately differs from Actual: Actual's finance engine and SQLite database run locally on the device, with optional synchronization. We are borrowing SQLite and ledger ideas, not Actual's local-first deployment model.
- A VM is operationally simple for this scale, but someone still owns OS updates, application restarts, HTTPS renewal, monitoring, and backups. Docker is optional; the framework, deployment tooling, and authentication approach are not yet selected.

If reliable offline entry becomes essential, revisit this architecture before implementation rather than treating synchronization as a small later addition.

### Local development and debugging

```text
Development computer                       Production Azure VM
Browser → local frontend/backend           Browser → HTTPS → frontend/backend
                 ↓                                              ↓
        Local development SQLite                      Production SQLite
```

- Run the frontend and backend on localhost using the same application code, database schema, and migrations as production. Development and deployment commands may differ; there must not be a separate financial implementation for development.
- Use a local SQLite file for development and isolated databases for automated tests. Never point development or test processes at production storage by default.
- Provide a documented local startup command and a repeatable way to seed/reset synthetic accounts, transactions, and tags. Support browser debugging, backend breakpoints, and local logs without uploading financial data.
- Configure database paths, ports, credentials, and environment-specific settings outside application logic. Keep development data, database files, backups, and secrets out of source control.
- Core development must not depend on Azure services. Any production-only integration, such as off-VM backup upload, should have an explicit local substitute or be disabled locally without weakening production requirements.
- Once dependencies are installed, core local workflows should work without internet access while the local backend is running. This is not an offline-client feature: stopping that backend makes those workflows unavailable.
- Before deployment, verify the production build, authentication, migrations, and backup/restore behavior with non-production data. Local convenience settings must not bypass production security.

## 10. Acceptance Examples

### Shared fixture A (v1 baseline, unchanged)

All amounts below are in CNY with two decimal places. All entries occur in the same test month, after the opening date. Checking starts at CNY 1,000.00; Savings starts at CNY 200.00. Under v2 both are cash-class accounts (Checking = Debit Card, Savings = Savings), and every entry is a single line, so all v1 expectations hold unchanged with line count = transaction count.

| Entry           | Account  |    Amount | Kind     | Tags                   |
| --------------- | -------- | --------: | -------- | ---------------------- |
| Opening balance | Checking | +1,000.00 | Opening  | None                   |
| Opening balance | Savings  |   +200.00 | Opening  | None                   |
| Salary          | Checking |   +500.00 | Ordinary | None                   |
| Hotel           | Checking |   -120.00 | Ordinary | Trip2026               |
| Meal            | Checking |    -30.00 | Ordinary | Trip2026, Reimbursable |
| Hotel refund    | Checking |    +20.00 | Ordinary | Trip2026               |
| Office supplies | Checking |    -40.00 | Ordinary | Reimbursable           |
| Transfer out    | Checking |   -200.00 | Transfer | Trip2026               |
| Transfer in     | Savings  |   +200.00 | Transfer | Trip2026               |

Expected balances: **Checking 1,130.00; Savings 400.00; combined 1,530.00.**

Expected ordinary activity summaries:

| Filter                      | Count | Money in | Money out | Signed net |
| --------------------------- | ----: | -------: | --------: | ---------: |
| All ordinary activity       |     5 |   520.00 |    190.00 |    +330.00 |
| Trip2026                    |     3 |    20.00 |    150.00 |    -130.00 |
| Reimbursable                |     2 |     0.00 |     70.00 |     -70.00 |
| Any: Trip2026, Reimbursable |     4 |    20.00 |    190.00 |    -170.00 |
| All: Trip2026, Reimbursable |     1 |     0.00 |     30.00 |     -30.00 |
| Trip2026, Savings only      |     0 |     0.00 |      0.00 |       0.00 |

The Savings register can still find its tagged transfer. Its ordinary activity summary is zero. Adding the two individual tag net totals gives -200.00, which is **not** the union total because the meal overlaps.

### Shared fixture B (v2: credit, splits, per-line tags, reconciliation)

An independent dataset. Debit Card (cash class) opens 2026-09-01 at CNY 2,000.00. Credit Card (credit class) opens 2026-09-01 with no opening entry (zero).

| #   | Date       | Entry              | Account     |  Total | Kind       | Lines (amount · category · tags)                                     |
| --- | ---------- | ------------------ | ----------- | -----: | ---------- | -------------------------------------------------------------------- |
| B0  | 2026-09-01 | Opening balance    | Debit Card  | +2,000 | Opening    | +2,000 · — · —                                                       |
| B1  | 2026-09-03 | Supermarket        | Credit Card |   -300 | Ordinary   | -200 · Groceries · — ; -100 · Household · Moving                     |
| B2  | 2026-09-05 | Movers             | Debit Card  |   -500 | Ordinary   | -500 · Household · Moving                                            |
| B3  | 2026-09-08 | Supermarket refund | Credit Card |    +50 | Ordinary   | +50 · Household · Moving                                             |
| B4  | 2026-09-20 | Card payment       | Debit → CC  |    250 | Transfer   | -250 Debit Card / +250 Credit Card                                   |
| B5  | 2026-09-21 | Restaurant         | Credit Card |   -120 | Ordinary   | -80 · Dining · Moving, Reimbursable ; -40 · Dining · Moving          |
| B6  | 2026-09-30 | Reconcile          | Debit Card  |    -10 | Adjustment | All Debit entries cleared; cleared balance 1,250.00; actual 1,240.00 |

Payees: B1 and B3 use payee `Supermarket`; B2 `Movers`; B5 `Restaurant`.

Expected balances: **Debit Card 1,240.00; Credit Card -120.00 (displayed "Owed 120.00"); combined 1,120.00.** Adjustments: -10.00 (excluded from activity).

Expected ordinary activity summaries (lines / transactions):

| Filter                    | Lines | Txns | Money in | Money out | Signed net |
| ------------------------- | ----: | ---: | -------: | --------: | ---------: |
| All ordinary activity     |     6 |    4 |    50.00 |    920.00 |    -870.00 |
| Moving                    |     5 |    4 |    50.00 |    720.00 |    -670.00 |
| Reimbursable              |     1 |    1 |     0.00 |     80.00 |     -80.00 |
| Any: Moving, Reimbursable |     5 |    4 |    50.00 |    720.00 |    -670.00 |
| All: Moving, Reimbursable |     1 |    1 |     0.00 |     80.00 |     -80.00 |
| Moving, Credit Card only  |     4 |    3 |    50.00 |    220.00 |    -170.00 |
| Category: Groceries       |     1 |    1 |     0.00 |    200.00 |    -200.00 |
| Category: Household       |     3 |    3 |    50.00 |    600.00 |    -550.00 |
| Category: Dining          |     2 |    1 |     0.00 |    120.00 |    -120.00 |

Category nets sum to the all-ordinary net (-870.00) because each line has one category. The `Moving` report shows -100.00 from the supermarket receipt, not -300.00.

### Required acceptance checks

1. **Tag identity:** Add Trip2026 twice to the hotel; it still has one membership and counts once. Creating `trip2026` selects the existing tag rather than creating another.
2. **No substring matches:** A separate `Trip20260` tag does not match Trip2026. Text `#Trip2026` in an untagged note does not match either.
3. **Empty tag selection:** Clearing selected tags removes the tag restriction; choosing Untagged explicitly matches only entries without memberships.
4. **Rename/archive:** Rename Trip2026 to Summer Trip, then archive it. Existing memberships and filtered totals remain unchanged. Restore makes it available for new assignments again.
5. **Edit amount:** In a fresh fixture, change the hotel to -100.00. Checking becomes 1,150.00; Trip2026 signed net becomes -110.00.
6. **Remove membership:** In a fresh fixture, remove Trip2026 from the meal. Trip2026 signed net becomes -100.00, Any remains -170.00, All becomes zero, and balances do not change.
7. **Equal amounts:** Add two distinct tagged purchases of -10.00. Both count; deduplication must not collapse equal amounts.
8. **Transfer integrity:** Edit the transfer to 250.00. Both sides update; combined balance and activity totals remain unchanged. Inject a persistence failure and verify neither side changes.
9. **Delete transfer:** Delete either transfer side through the transfer action. Both disappear, balances adjust, and ordinary activity totals remain unchanged.
10. **Credit card:** On a separate zero-balance card account, record a purchase of -50.00 and a 50.00 payment from Checking. The card returns to zero; the purchase contributes money out once, and the payment contributes no ordinary activity.
11. **Dates:** Entries exactly on report start/end dates are included. Changing timezone does not move them. Invalid and future dates are rejected without losing input.
12. **History:** Archive an account or category. Historical reports retain its entries and default all-account totals do not silently shrink.
13. **Pagination and drill-down:** With enough entries for multiple pages, summary values equal the full matching set. Drill-down shows the same contributing set and exclusions.
14. **Recovery:** Export and restore the fixture, including renamed/archived tags. Compare IDs, counts, memberships, balances, and all summary values. Reject a backup with a missing transfer side without changing existing data.
15. **Cross-device web use:** Create and tag a transaction in a phone-sized browser. After refetching on a desktop browser authenticated as the same owner, see the same record and totals. Verify core workflows on the agreed browser matrix.
16. **Hosted save failures:** Interrupt connectivity during a save. Do not show unconfirmed success; retry safely without creating duplicate entries. Reject a stale edit from another tab instead of overwriting a newer version.
17. **Hosted protection and recovery:** Unauthenticated requests cannot read or mutate financial data. Data survives application/VM restarts, and a consistent off-VM backup can restore the dataset on a replacement instance.

#### v2 acceptance checks (fixture B unless stated)

18. **Split sum:** Saving B1 with lines -200.00 and -90.00 is rejected with the remaining amount shown; input is kept and nothing persists.
19. **Per-line All:** In a fresh fixture, move `Reimbursable` from B5 line 1 to line 2 and remove `Moving` from line 2. All: Moving, Reimbursable becomes zero; Any still includes both lines.
20. **Split atomicity:** Inject a persistence failure while editing B1's lines and tags; the original lines, categories, and tags remain unchanged.
21. **Credit account:** Credit Card shows "Owed 120.00". The refund B3 reduces the amount owed and counts as money in; the payment B4 contributes no activity on either side.
22. **Payees:** Typing `supermarket` selects `Supermarket`. A new single-line Supermarket entry prefills Household (last used on B3). Merging a duplicate `Super Market` into `Supermarket` reassigns its entries; balances and totals do not change.
23. **Reconcile:** B6 produces exactly one -10.00 adjustment, Debit Card balance 1,240.00, all Debit entries Reconciled, and unchanged activity totals. Answering "Yes" to a matching balance creates no adjustment. Editing B2's amount afterward requires confirmation.
24. **Schedule approval:** Using a **synthetic test calendar** (2026-10-01..07 holidays; Saturday 2026-10-10 a makeup workday — test data, not a claim about the official calendar), a monthly Rent schedule of -3,000.00 on the 1st with "Next working day" is due 2026-10-08. Before approval no balance changes; after approval one entry dated 2026-10-08 links to the schedule; a retried approval creates no duplicate.
25. **Working-day rules:** "Previous working day" moves Saturday 2026-08-15 to Friday 2026-08-14. An occurrence on makeup workday 2026-10-10 stays put. A monthly schedule anchored 2027-01-31 falls on 2027-02-28 and then 2027-03-31 (no drift). A year without calendar data falls back to weekends-only and shows a warning.
26. **Skip and overdue:** Two missed months show two Needs-approval items. Skipping one creates no entry and advances the schedule; editing the schedule does not change already-approved entries.
27. **v2 recovery:** Export/restore round-trips lines, line tags, payees, schedules, calendar data, cleared states, and reconciliation history with identical fixture B results. A backup whose split lines do not sum to the total is rejected without changing existing data.

## 11. Implementation Handoff Checklist

Scope review is complete enough to start technical planning. These are future tasks, not claims that an implementation exists.

**v2 note:** Step 1 is complete (`IMPLEMENTATION_PLAN.md`), and M0 foundations exist. The plan's v2 milestones now sequence the work, including splits/payees (core), reconciliation, and scheduling. The steps below remain as the original v1 checklist.

### Step 1 — Write the technical implementation plan

- [ ] Select a small frontend/backend stack and create a separate app project, not new finance-app modules inside Actual.
- [ ] Define the SQLite schema, migrations, money/date validation, and transaction/tag query rules.
- [ ] Define application endpoints, authentication/session handling, safe retries, and stale-edit handling.
- [ ] Document local startup, sample-data seeding, isolated test databases, and the Azure deployment shape.
- [ ] Resolve the planning items in Section 12; bring back only material product tradeoffs for owner review.

### Step 2 — Build the first end-to-end workflow locally

- [ ] Start the frontend/backend with a local SQLite database and initialize CNY settings.
- [ ] Create one account with an opening date and balance.
- [ ] Record a purchase and assign a tag through the entry form.
- [ ] Open the tag's matching transactions and money-in/out/net summary.
- [ ] Reload the app and verify the entry, tag assignment, balance, and total persist.
- [ ] Automate this path plus amount parsing and the purchase/refund calculation. Use synthetic data only.

### Step 3 — Complete financial correctness and supporting features

- [ ] Add atomic linked transfers, opening-balance corrections, and transaction edit/delete.
- [ ] Add Any/All tag filtering, bulk tagging, rename/archive, and overlap-safe totals.
- [ ] Add flat categories, monthly/category summaries, and account archiving without losing history.
- [ ] Automate the Section 10 fixture, full-result totals, failure handling, and cross-device refresh behavior.

### Step 4 — Make the app safe for real data

- [ ] Implement and test full export/restore and migration recovery before entering real financial records.
- [ ] Require login/authorization, HTTPS, protected secrets, and persistent SQLite storage for deployment.
- [ ] Schedule consistent backups outside the VM; test restoration on a replacement instance.
- [ ] Test core workflows on the agreed phone/desktop browser matrix, including accessibility and the target data volume.
- [ ] Validate with the owner's representative sample transactions, then approve real-data use.

Do not add advanced charts or deferred features before this workflow is correct and recoverable.

## 12. Remaining Planning Decisions

Settled product decisions are consolidated in Section 1. There is no need for another line-by-line PRD approval round before writing the technical plan. The following items need implementation recommendations or targeted clarification, not a redesign of the core app.

| Item                         | What remains to decide                                                                                                                                                                                                                                                         | When                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Stack and project setup      | Framework, backend runtime, database access/migration tools, new project location, and local commands. Keep the app separate from Actual.                                                                                                                                      | Technical plan, before scaffolding.                                 |
| UI language and date context | Initial interface language and the timezone used for “today” and monthly defaults. Do not infer either from CNY; preserve transaction dates as calendar dates.                                                                                                                 | Before finalizing entry/report behavior.                            |
| Detailed policies            | Review defaults for pre-opening-date entries, editing archived accounts, tag deletion/normalization, transfer-tag propagation, and restore replacement. Flag restrictions that materially affect the approved workflows rather than silently treating them as owner decisions. | Technical plan and relevant feature implementation.                 |
| Security design              | Login/session mechanism, owner-account setup/recovery, deployment access controls, and encryption boundaries.                                                                                                                                                                  | Plan before API implementation; verify before remote real-data use. |
| Backup operations            | Off-VM destination, schedule, retention, encryption/access controls, and a tested recovery procedure. Azure Blob Storage is a candidate, not yet selected.                                                                                                                     | Before real-data launch.                                            |
| Deployment operations        | Domain/HTTPS, VM configuration, process management or containerization, updates, and monitoring.                                                                                                                                                                               | Before hosted validation.                                           |
| Test targets                 | Browser/device matrix, measurable responsiveness goals, and sample data reflecting actual usage.                                                                                                                                                                               | Define in the technical plan; verify before launch.                 |
| Holiday calendar data (v2)   | Which years to bundle at release, verified against State Council notices; how the owner is reminded to load the next year's calendar when it is announced.                                                                                                                     | Before the scheduling milestone.                                    |

Recommended defaults for specialized reimbursement tracking and Actual-data import remain deferred. Reconciliation is now in scope (Section 5.8). Reopen deferred items only if representative transactions reveal a real need. Two or three examples of the owner's tags would improve sample-data testing, but are not a blocker.

## Appendix A — Source References

- **[A1] Architecture and storage:** [Architecture notes](packages/docs/docs/contributing/project-details/architecture.md), [database details](packages/docs/docs/contributing/project-details/database.md).
- **[A2] Transaction model:** [TransactionEntity](packages/loot-core/src/types/models/transaction.ts), [AQL schema](packages/loot-core/src/server/aql/schema/index.ts).
- **[A3] Accounts and balances:** [AccountEntity](packages/loot-core/src/types/models/account.ts), [account handlers](packages/loot-core/src/server/accounts/app.ts), especially `getAccountBalance`, `createAccount`, and `closeAccount`.
- **[A4] Categories:** [CategoryEntity](packages/loot-core/src/types/models/category.ts), [model validation](packages/loot-core/src/server/models.ts).
- **[A5] Transfers and splits:** [Transfer implementation](packages/loot-core/src/server/transactions/transfer.ts), [transfer documentation](packages/docs/docs/transactions/transfers.md), [split-transaction documentation](packages/docs/docs/transactions/split-transactions.md).
- **[A6] Tag representation and lifecycle:** [Tag documentation](packages/docs/docs/transactions/tags.md), [TagEntity](packages/loot-core/src/types/models/tags.ts), [tag handlers](packages/loot-core/src/server/tags/app.ts), [database tag functions](packages/loot-core/src/server/db/index.ts), [tag text helpers](packages/loot-core/src/shared/tags.ts), [tag lifecycle tests](packages/loot-core/src/server/tags/app.test.ts).
- **[A7] Tag filters:** [Condition-to-query implementation](packages/loot-core/src/server/transactions/transaction-rules.ts), especially `hasTags` and `hasAnyTag`; [query tests](packages/loot-core/src/server/transactions/transaction-rules.test.ts), [filter documentation](packages/docs/docs/transactions/filters.md).
- **[A8] Reporting:** [Report overview](packages/docs/docs/reports/index.md), [cash-flow queries and calculations](packages/desktop-client/src/components/reports/spreadsheets/cash-flow-spreadsheet.tsx), [grouped report query](packages/desktop-client/src/components/reports/spreadsheets/makeQuery.ts), [saved report model/handlers](packages/loot-core/src/server/reports/app.ts).
- **[A9] Recovery and reconciliation:** [Backup implementation](packages/loot-core/src/server/budgetfiles/backups.ts), [reconciliation documentation](packages/docs/docs/accounts/reconciliation.md).
- **[A10] Reuse option:** [API guide](packages/docs/docs/api/index.md), [public methods](packages/api/methods.ts), [API model mappings](packages/loot-core/src/server/api-models.ts), [browser API entry](packages/api/index.browser.ts), [package exports](packages/api/package.json).

## Appendix B — Revision History

| Version | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0.1     | Initial review draft based on the owner's account/transaction/report/storage needs, added tag aggregation requirement, and source review of Actual. All unconfirmed scope decisions remain explicit.                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.2     | Recorded approval of Section 1 core proposals and preferences for broad platform reach, simple SQLite storage, and Azure VM hosting. Recommended responsive web with a central backend database; added hosted reliability/security requirements. Offline support and the remaining detailed requirements are still under review.                                                                                                                                                                                                                                                                             |
| 0.3     | Recorded approval of online-only v1 access. Clarified local frontend/backend development, separate SQLite databases for development/test/production, and independence from Azure for core local workflows.                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.4     | Recorded conversational approval of summarized daily workflows and aggregation behavior, with transaction entry and tagging as the primary tasks. Explicitly left unread Section 5 details and other unsummarized rules under review.                                                                                                                                                                                                                                                                                                                                                                        |
| 0.5     | Recorded approval of the summarized tag experience: dedicated selection/creation, multiple tags, case-insensitive names, filtered totals, rename/archive, and bulk assignment/removal. Unsummarized edge cases remain proposed.                                                                                                                                                                                                                                                                                                                                                                              |
| 0.6     | Recorded approval of summarized transaction-entry defaults, corrections, refunds, and completed-activity-only scope. Currency selection remains open.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.7     | Recorded CNY as the sole v1 currency; specified two-decimal precision and integer-fen storage, and labeled the acceptance fixture accordingly.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 1.0     | Recorded approval of the final scope summary: account setup/history, flat categories, paired transfers, table-first reports, responsive web/backend SQLite on Azure, local development, and login/HTTPS/export/restore/off-VM backups. Consolidated approved priorities, replaced resolved questions with planning decisions, and added the first-workflow implementation checklist. Detailed unsummarized policies remain recommendations.                                                                                                                                                                  |
| 2.0     | Owner-approved scope revision (2026-12-03): cash/credit account classes; split transactions with per-line categories and tags; managed payees; scheduled transactions with an approval queue and Chinese working-day calendar (weekends, public holidays, 调休); cleared/reconciled states with a reconcile-and-adjust flow; custom date/tag reports. Accepted recommendations: line counts plus distinct transaction counts, adjustments excluded from activity, upcoming occurrences shown greyed but excluded from balances. Added fixture B and acceptance checks 18–27. Budgeting remains out of scope. |
