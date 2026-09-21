CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES
	('currency_code', 'CNY'),
	('minor_unit', '2');

CREATE TABLE accounts (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	type TEXT NOT NULL CHECK (type IN ('bank', 'cash', 'credit_card', 'other')),
	archived INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE categories (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	archived INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE tags (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL UNIQUE,
	archived INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE transactions (
	id TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts(id),
	date TEXT NOT NULL,
	amount INTEGER NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('ordinary', 'opening_balance', 'transfer')),
	category_id TEXT REFERENCES categories(id),
	payee TEXT,
	notes TEXT,
	transfer_id TEXT,
	version INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE transaction_tags (
	transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
	tag_id TEXT NOT NULL REFERENCES tags(id),
	PRIMARY KEY (transaction_id, tag_id)
);

CREATE TABLE idempotency_keys (
	key TEXT PRIMARY KEY,
	response TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE INDEX idx_transactions_account_date ON transactions(account_id, date);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_kind ON transactions(kind);
CREATE INDEX idx_transaction_tags_tag_transaction ON transaction_tags(tag_id, transaction_id);
