import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ReconcilePreview, ReconcileResult, ReconciliationRecord } from '../../types.ts';
import { isFutureDate, isValidDate, todayShanghai } from '../domain/dates.ts';
import { formatFen, parseFen } from '../domain/money.ts';
import { getAccount } from './accounts.ts';
import { AppError } from './errors.ts';
import { getTransaction } from './transactions.ts';

export interface ReconcileInput {
	/** Decimal CNY string of the real-world balance. */
	actualBalance: string;
	/** Required when actualBalance differs from the cleared balance (REC-04). */
	createAdjustment?: boolean;
	/** Optional reconciliation date (defaults to today Asia/Shanghai). */
	date?: string;
}

interface ReconciliationRow {
	id: string;
	account_id: string;
	date: string;
	confirmed_balance: number;
	adjustment_transaction_id: string | null;
	adjustment_amount: number | null;
	created_at: string;
}

function toRecord(row: ReconciliationRow): ReconciliationRecord {
	return {
		id: row.id,
		accountId: row.account_id,
		date: row.date,
		confirmedBalance: row.confirmed_balance,
		adjustmentTransactionId: row.adjustment_transaction_id,
		adjustmentAmount: row.adjustment_amount,
		createdAt: row.created_at
	};
}

export function listReconciliations(
	db: Database.Database,
	accountId: string
): ReconciliationRecord[] {
	const account = getAccount(db, accountId);
	if (!account) throw new AppError('NOT_FOUND', 'Account not found');

	const rows = db
		.prepare(
			`SELECT
				r.id,
				r.account_id,
				r.date,
				r.confirmed_balance,
				r.adjustment_transaction_id,
				t.amount AS adjustment_amount,
				r.created_at
			 FROM reconciliations r
			 LEFT JOIN transactions t ON t.id = r.adjustment_transaction_id
			 WHERE r.account_id = ?
			 ORDER BY r.date DESC, r.created_at DESC`
		)
		.all(accountId) as ReconciliationRow[];

	return rows.map(toRecord);
}

export function getReconcilePreview(db: Database.Database, accountId: string): ReconcilePreview {
	const account = getAccount(db, accountId);
	if (!account) throw new AppError('NOT_FOUND', 'Account not found');

	const counts = db
		.prepare(
			`SELECT
				COALESCE(SUM(CASE WHEN cleared = 'uncleared' THEN 1 ELSE 0 END), 0) AS uncleared_count,
				COALESCE(SUM(CASE WHEN cleared = 'cleared' THEN 1 ELSE 0 END), 0) AS cleared_count
			 FROM transactions
			 WHERE account_id = ?`
		)
		.get(accountId) as { uncleared_count: number; cleared_count: number };

	const history = listReconciliations(db, accountId);

	return {
		account,
		clearedBalance: account.clearedBalance,
		unclearedCount: counts.uncleared_count,
		clearedCount: counts.cleared_count,
		lastReconciliation: history[0] ?? null
	};
}

/**
 * REC-02: Shortcut to mark all uncleared entries up to today as cleared.
 */
export function clearThroughToday(
	db: Database.Database,
	accountId: string,
	now: Date = new Date()
): { clearedCount: number; preview: ReconcilePreview } {
	const account = getAccount(db, accountId);
	if (!account) throw new AppError('NOT_FOUND', 'Account not found');
	if (account.archived) {
		throw new AppError('VALIDATION', 'Reopen this archived account before reconciling');
	}

	const today = todayShanghai(now);
	const res = db
		.prepare(
			`UPDATE transactions
			 SET cleared = 'cleared', updated_at = ?
			 WHERE account_id = ? AND cleared = 'uncleared' AND date <= ?`
		)
		.run(now.toISOString(), accountId, today);

	return {
		clearedCount: res.changes,
		preview: getReconcilePreview(db, accountId)
	};
}

/**
 * REC-03..07: Reconcile an account against its actual balance.
 * - If actualBalance === clearedBalance: marks all Cleared entries Reconciled, no adjustment.
 * - If actualBalance !== clearedBalance: requires createAdjustment=true, posts a reconciled
 *   adjustment entry for the difference dated today (or supplied date <= today), then marks all
 *   Cleared entries Reconciled, atomically.
 */
export function reconcileAccount(
	db: Database.Database,
	accountId: string,
	input: ReconcileInput,
	now: Date = new Date()
): ReconcileResult {
	const account = getAccount(db, accountId);
	if (!account) throw new AppError('NOT_FOUND', 'Account not found');
	if (account.archived) {
		throw new AppError('VALIDATION', 'Reopen this archived account before reconciling');
	}

	const parsed = parseFen((input.actualBalance ?? '').trim());
	if (!parsed.ok) {
		throw new AppError('VALIDATION', parsed.error, {
			fieldErrors: { actualBalance: parsed.error }
		});
	}

	const date = (input.date ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		throw new AppError('VALIDATION', 'Invalid calendar date (expected YYYY-MM-DD)', {
			fieldErrors: { date: 'Invalid calendar date' }
		});
	}
	if (isFutureDate(date, now)) {
		throw new AppError('VALIDATION', 'Reconciliation date cannot be in the future', {
			fieldErrors: { date: 'Cannot be in the future' }
		});
	}

	const actualFen = parsed.fen;
	const difference = actualFen - account.clearedBalance;

	if (difference !== 0 && !input.createAdjustment) {
		throw new AppError(
			'VALIDATION',
			`Cleared balance differs by CNY ${formatFen(difference)}. Clear more entries or confirm creating a reconciliation adjustment.`,
			{
				fieldErrors: {
					actualBalance: `Difference of CNY ${formatFen(difference)} requires confirmation to create an adjustment`
				}
			}
		);
	}

	const recId = randomUUID();
	const ts = now.toISOString();
	let adjustmentTxnId: string | null = null;
	let reconciledCount = 0;

	db.transaction(() => {
		if (difference !== 0) {
			adjustmentTxnId = randomUUID();
			const lineId = randomUUID();
			db.prepare(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'adjustment', NULL, NULL, 'reconciled', NULL, 1, ?, ?)`
			).run(adjustmentTxnId, accountId, date, difference, ts, ts);

			db.prepare(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`
			).run(lineId, adjustmentTxnId, difference);
		}

		const updated = db
			.prepare(
				`UPDATE transactions
				 SET cleared = 'reconciled', updated_at = ?
				 WHERE account_id = ? AND cleared = 'cleared'`
			)
			.run(ts, accountId);
		reconciledCount = updated.changes;

		db.prepare(
			`INSERT INTO reconciliations (id, account_id, date, confirmed_balance, adjustment_transaction_id, created_at)
			 VALUES (?, ?, ?, ?, ?, ?)`
		).run(recId, accountId, date, actualFen, adjustmentTxnId, ts);
	})();

	const adjustment = adjustmentTxnId ? getTransaction(db, adjustmentTxnId) : null;
	const reconciliation = listReconciliations(db, accountId).find((r) => r.id === recId)!;
	return {
		reconciliation,
		reconciledCount,
		adjustment,
		account: getAccount(db, accountId)!
	};
}

export interface AdjustBalanceInput {
	/** Desired new current/working balance as a decimal CNY string. */
	targetBalance: string;
	/** Optional date (defaults to today Asia/Shanghai). */
	date?: string;
	/** Optional note for the adjustment transaction. */
	notes?: string | null;
}

export interface AdjustBalanceResult {
	adjustment: ReturnType<typeof getTransaction>;
	account: NonNullable<ReturnType<typeof getAccount>>;
}

/**
 * YNAB-style working balance edit: posts a cleared `adjustment` transaction for
 * `targetBalance - account.balance` (excluded from ordinary income/expense totals).
 * No-ops cleanly if the difference is 0.
 */
export function adjustAccountBalance(
	db: Database.Database,
	accountId: string,
	input: AdjustBalanceInput,
	now: Date = new Date()
): AdjustBalanceResult {
	const account = getAccount(db, accountId);
	if (!account) throw new AppError('NOT_FOUND', 'Account not found');
	if (account.archived) {
		throw new AppError('VALIDATION', 'Reopen this archived account before adjusting its balance');
	}

	const parsed = parseFen((input.targetBalance ?? '').trim());
	if (!parsed.ok) {
		throw new AppError('VALIDATION', parsed.error, {
			fieldErrors: { targetBalance: parsed.error }
		});
	}

	const date = (input.date ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		throw new AppError('VALIDATION', 'Invalid calendar date (expected YYYY-MM-DD)', {
			fieldErrors: { date: 'Invalid calendar date' }
		});
	}
	if (isFutureDate(date, now)) {
		throw new AppError('VALIDATION', 'Adjustment date cannot be in the future', {
			fieldErrors: { date: 'Cannot be in the future' }
		});
	}

	const difference = parsed.fen - account.balance;
	if (difference === 0) {
		return { adjustment: null, account };
	}

	const notes = input.notes?.trim() ? input.notes.trim() : null;
	const ts = now.toISOString();
	const adjustmentTxnId = randomUUID();
	const lineId = randomUUID();

	db.transaction(() => {
		db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'adjustment', NULL, ?, 'cleared', NULL, 1, ?, ?)`
		).run(adjustmentTxnId, accountId, date, difference, notes, ts, ts);

		db.prepare(
			`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
			 VALUES (?, ?, 0, ?, NULL, NULL)`
		).run(lineId, adjustmentTxnId, difference);
	})();

	return {
		adjustment: getTransaction(db, adjustmentTxnId),
		account: getAccount(db, accountId)!
	};
}
