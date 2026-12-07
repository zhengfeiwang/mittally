-- Allow accounts with the same name when they differ in class or type
-- (e.g. a bank's debit card and credit card sharing the bank name).

CREATE TABLE accounts_new (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	name_normalized TEXT NOT NULL,
	class TEXT NOT NULL CHECK (class IN ('cash', 'credit')),
	type TEXT NOT NULL CHECK (
		(class = 'cash' AND type IN ('wallet', 'debit_card', 'savings', 'digital_wallet', 'other'))
		OR (class = 'credit' AND type IN ('credit_card', 'other'))
	),
	archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (name_normalized, class, type)
);

INSERT INTO accounts_new (id, name, name_normalized, class, type, archived, created_at, updated_at)
SELECT id, name, name_normalized, class, type, archived, created_at, updated_at FROM accounts;

DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;
