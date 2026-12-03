-- Schema v2 (PRD v2.0, 2026-12-03). Rewritten in place before any real data existed;
-- after launch, every change must be a new numbered migration.

CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES
	('currency_code', 'CNY'),
	('minor_unit', '2');

-- ACC-02: class is cash ("direct envelope") or credit ("deferred payment pool");
-- type is descriptive and must belong to its class.
CREATE TABLE accounts (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	class TEXT NOT NULL CHECK (class IN ('cash', 'credit')),
	type TEXT NOT NULL CHECK (
		(class = 'cash' AND type IN ('wallet', 'debit_card', 'savings', 'digital_wallet', 'other'))
		OR (class = 'credit' AND type IN ('credit_card', 'other'))
	),
	archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE categories (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE tags (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

-- PAY-01..05
CREATE TABLE payees (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	last_category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
	archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

-- SCH-01..08. A schedule is a template; occurrence n has nominal date
-- anchor_date + n * interval (frequency units), clamped to month end (SCH-02/03).
CREATE TABLE schedules (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('ordinary', 'transfer')),
	account_id TEXT NOT NULL REFERENCES accounts(id),
	to_account_id TEXT REFERENCES accounts(id),
	payee_id TEXT REFERENCES payees(id),
	amount INTEGER NOT NULL CHECK (amount <> 0),
	notes TEXT,
	frequency TEXT NOT NULL CHECK (frequency IN ('once', 'daily', 'weekly', 'monthly', 'yearly')),
	interval INTEGER NOT NULL DEFAULT 1 CHECK (interval >= 1),
	anchor_date TEXT NOT NULL,
	end_date TEXT,
	end_after_count INTEGER CHECK (end_after_count IS NULL OR end_after_count >= 1),
	working_day_rule TEXT NOT NULL DEFAULT 'none' CHECK (working_day_rule IN ('none', 'previous', 'next')),
	next_occurrence INTEGER NOT NULL DEFAULT 0 CHECK (next_occurrence >= 0),
	active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
	version INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	CHECK (
		(kind = 'ordinary' AND to_account_id IS NULL)
		OR (kind = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id AND payee_id IS NULL)
	)
);

CREATE TABLE schedule_lines (
	id TEXT PRIMARY KEY,
	schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
	position INTEGER NOT NULL CHECK (position >= 0),
	amount INTEGER NOT NULL CHECK (amount <> 0),
	category_id TEXT REFERENCES categories(id),
	memo TEXT,
	UNIQUE (schedule_id, position)
);

CREATE TABLE schedule_line_tags (
	line_id TEXT NOT NULL REFERENCES schedule_lines(id) ON DELETE CASCADE,
	tag_id TEXT NOT NULL REFERENCES tags(id),
	PRIMARY KEY (line_id, tag_id)
);

-- transactions.amount is the signed total; transaction_lines carry the split.
-- Invariant (service-enforced, restore-validated): SUM(lines.amount) = transactions.amount.
CREATE TABLE transactions (
	id TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts(id),
	date TEXT NOT NULL,
	amount INTEGER NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('ordinary', 'opening_balance', 'transfer', 'adjustment')),
	payee_id TEXT REFERENCES payees(id),
	notes TEXT,
	cleared TEXT NOT NULL DEFAULT 'uncleared' CHECK (cleared IN ('uncleared', 'cleared', 'reconciled')),
	transfer_id TEXT,
	schedule_id TEXT REFERENCES schedules(id) ON DELETE SET NULL,
	schedule_occurrence INTEGER,
	version INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	CHECK ((kind = 'transfer') = (transfer_id IS NOT NULL)),
	CHECK (kind = 'ordinary' OR payee_id IS NULL),
	CHECK ((schedule_id IS NULL) = (schedule_occurrence IS NULL))
);

CREATE TABLE transaction_lines (
	id TEXT PRIMARY KEY,
	transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
	position INTEGER NOT NULL CHECK (position >= 0),
	amount INTEGER NOT NULL CHECK (amount <> 0),
	category_id TEXT REFERENCES categories(id),
	memo TEXT,
	UNIQUE (transaction_id, position)
);

CREATE TABLE line_tags (
	line_id TEXT NOT NULL REFERENCES transaction_lines(id) ON DELETE CASCADE,
	tag_id TEXT NOT NULL REFERENCES tags(id),
	PRIMARY KEY (line_id, tag_id)
);

-- CAL-01..04: overrides to the Monday-Friday default. A year is "loaded" only if
-- present in calendar_years; otherwise weekends-only fallback with a warning.
CREATE TABLE calendar_years (
	year INTEGER PRIMARY KEY,
	source TEXT NOT NULL CHECK (source IN ('bundled', 'owner')),
	note TEXT,
	updated_at TEXT NOT NULL
);

CREATE TABLE calendar_days (
	date TEXT PRIMARY KEY,
	day_type TEXT NOT NULL CHECK (day_type IN ('holiday', 'workday')),
	name TEXT,
	source TEXT NOT NULL CHECK (source IN ('bundled', 'owner')),
	updated_at TEXT NOT NULL
);

-- REC-07: history only; balances are always derived from transactions.
CREATE TABLE reconciliations (
	id TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts(id),
	date TEXT NOT NULL,
	confirmed_balance INTEGER NOT NULL,
	adjustment_transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL
);

CREATE TABLE idempotency_keys (
	key TEXT PRIMARY KEY,
	response TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE INDEX idx_transactions_account_date ON transactions(account_id, date);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_kind ON transactions(kind);
CREATE INDEX idx_transactions_payee ON transactions(payee_id);
CREATE INDEX idx_transactions_transfer ON transactions(transfer_id);
-- SCH-05: approving the same occurrence twice must not create two entries
-- (a transfer occurrence produces two rows, so uniqueness includes the account).
CREATE UNIQUE INDEX idx_transactions_schedule_occurrence
	ON transactions(schedule_id, schedule_occurrence, account_id)
	WHERE schedule_id IS NOT NULL;
CREATE INDEX idx_transaction_lines_transaction ON transaction_lines(transaction_id);
CREATE INDEX idx_transaction_lines_category ON transaction_lines(category_id);
CREATE INDEX idx_line_tags_tag_line ON line_tags(tag_id, line_id);
CREATE INDEX idx_schedule_lines_schedule ON schedule_lines(schedule_id);
CREATE INDEX idx_reconciliations_account_date ON reconciliations(account_id, date);
