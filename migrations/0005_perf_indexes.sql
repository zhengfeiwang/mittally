-- M6 performance indexes (verified at 50k ordinary transactions / 200 tags / 20 accounts)

CREATE INDEX IF NOT EXISTS idx_transactions_date_id ON transactions(date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_kind_date ON transactions(kind, date);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_txn_amt
	ON transaction_lines(transaction_id, amount, category_id);
