import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
	ACCOUNT_TYPES_BY_CLASS,
	type AccountClass,
	type AccountSummary,
	type AccountsResponse,
	type AccountType
} from '../../types.ts';
import { isFutureDate, isValidDate, todayShanghai } from '../domain/dates.ts';
import { formatFen, parseFen } from '../domain/money.ts';
import { validateEntityName } from '../domain/names.ts';
import { AppError } from './errors.ts';

export interface CreateAccountInput {
	name: string;
	class: AccountClass;
	type: AccountType;
	notes?: string | null;
	openingDate?: string;
	openingBalance?: string;
}

export interface UpdateAccountInput {
	name?: string;
	notes?: string | null;
}

export interface UpdateOpeningBalanceInput {
	openingDate: string;
	openingBalance: string;
}

interface AccountRow {
	id: string;
	name: string;
	class: AccountClass;
	type: AccountType;
	notes: string | null;
	archived: number;
	balance: number;
	cleared_balance: number;
	opening_date: string | null;
	opening_balance: number;
}

function toSummary(row: AccountRow): AccountSummary {
	return {
		id: row.id,
		name: row.name,
		class: row.class,
		type: row.type,
		notes: row.notes,
		archived: row.archived === 1,
		balance: row.balance,
		clearedBalance: row.cleared_balance,
		openingDate: row.opening_date,
		openingBalance: row.opening_balance
	};
}

const SELECT_ACCOUNT_SUMMARIES = `
	SELECT
		a.id,
		a.name,
		a.class,
		a.type,
		a.notes,
		a.archived,
		COALESCE(SUM(t.amount), 0) AS balance,
		COALESCE(SUM(CASE WHEN t.cleared IN ('cleared', 'reconciled') THEN t.amount ELSE 0 END), 0) AS cleared_balance,
		MAX(CASE WHEN t.kind = 'opening_balance' THEN t.date END) AS opening_date,
		COALESCE(SUM(CASE WHEN t.kind = 'opening_balance' THEN t.amount ELSE 0 END), 0) AS opening_balance
	FROM accounts a
	LEFT JOIN transactions t ON t.account_id = a.id
`;

export function listAccounts(db: Database.Database): AccountsResponse {
	const rows = db
		.prepare(
			`${SELECT_ACCOUNT_SUMMARIES}
			 GROUP BY a.id
			 ORDER BY a.archived ASC, a.class ASC, a.name_normalized ASC`
		)
		.all() as AccountRow[];

	const accounts = rows.map(toSummary);
	const combinedBalance = accounts.reduce((sum, account) => sum + account.balance, 0);
	return { accounts, combinedBalance, includesArchived: true };
}

export function getAccount(db: Database.Database, id: string): AccountSummary | null {
	const row = db
		.prepare(
			`${SELECT_ACCOUNT_SUMMARIES}
			 WHERE a.id = ?
			 GROUP BY a.id`
		)
		.get(id) as AccountRow | undefined;
	return row ? toSummary(row) : null;
}

export function createAccount(
	db: Database.Database,
	input: CreateAccountInput,
	now: Date = new Date()
): AccountSummary {
	const fieldErrors: Record<string, string> = {};

	const nameResult = validateEntityName(input.name ?? '', 'Account name');
	if (!nameResult.ok) {
		fieldErrors.name = nameResult.error;
	}

	if (input.class !== 'cash' && input.class !== 'credit') {
		fieldErrors.class = 'Account class must be cash or credit';
	} else if (!ACCOUNT_TYPES_BY_CLASS[input.class].includes(input.type)) {
		fieldErrors.type = `Type "${input.type}" is not valid for ${input.class} accounts`;
	}

	const rawBalance = (input.openingBalance ?? '0').trim() || '0';
	const parsedBalance = parseFen(rawBalance);
	if (!parsedBalance.ok) {
		fieldErrors.openingBalance = parsedBalance.error;
	}

	const openingDate = (input.openingDate ?? '').trim() || todayShanghai(now);
	if (!isValidDate(openingDate)) {
		fieldErrors.openingDate = 'Invalid calendar date (expected YYYY-MM-DD)';
	} else if (isFutureDate(openingDate, now)) {
		fieldErrors.openingDate = 'Opening date cannot be in the future';
	}

	if (Object.keys(fieldErrors).length > 0) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	if (!nameResult.ok || !parsedBalance.ok) {
		throw new AppError('VALIDATION', 'Invalid account input');
	}

	const existing = db
		.prepare('SELECT id FROM accounts WHERE name_normalized = ? AND class = ? AND type = ?')
		.get(nameResult.normalized, input.class, input.type);
	if (existing) {
		throw new AppError('CONFLICT', 'An account with this name and type already exists', {
			fieldErrors: { name: 'An account with this name and type already exists' }
		});
	}

	const accountId = randomUUID();
	const timestamp = now.toISOString();
	const notes = input.notes?.trim() ? input.notes.trim() : null;

	db.transaction(() => {
		db.prepare(
			`INSERT INTO accounts (id, name, name_normalized, class, type, notes, archived, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
		).run(
			accountId,
			nameResult.display,
			nameResult.normalized,
			input.class,
			input.type,
			notes,
			timestamp,
			timestamp
		);

		if (parsedBalance.fen !== 0) {
			const txnId = randomUUID();
			const lineId = randomUUID();
			db.prepare(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'opening_balance', NULL, NULL, 'reconciled', NULL, 1, ?, ?)`
			).run(txnId, accountId, openingDate, parsedBalance.fen, timestamp, timestamp);

			db.prepare(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`
			).run(lineId, txnId, parsedBalance.fen);
		}
	})();

	return getAccount(db, accountId)!;
}

export function updateAccount(
	db: Database.Database,
	id: string,
	input: UpdateAccountInput,
	now: Date = new Date()
): AccountSummary {
	const current = getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	let nextName = current.name;
	let nextNormalized = current.name.trim().normalize('NFC').toLowerCase();

	if (input.name !== undefined) {
		const nameResult = validateEntityName(input.name ?? '', 'Account name');
		if (!nameResult.ok) {
			throw new AppError('VALIDATION', nameResult.error, {
				fieldErrors: { name: nameResult.error }
			});
		}
		const conflict = db
			.prepare(
				'SELECT id FROM accounts WHERE name_normalized = ? AND class = ? AND type = ? AND id <> ?'
			)
			.get(nameResult.normalized, current.class, current.type, id);
		if (conflict) {
			throw new AppError('CONFLICT', 'Another account of the same type already uses this name', {
				fieldErrors: { name: 'Another account of the same type already uses this name' }
			});
		}
		nextName = nameResult.display;
		nextNormalized = nameResult.normalized;
	}

	const nextNotes =
		input.notes !== undefined ? (input.notes?.trim() ? input.notes.trim() : null) : current.notes;

	db.prepare(
		'UPDATE accounts SET name = ?, name_normalized = ?, notes = ?, updated_at = ? WHERE id = ?'
	).run(nextName, nextNormalized, nextNotes, now.toISOString(), id);

	return getAccount(db, id)!;
}

export function renameAccount(
	db: Database.Database,
	id: string,
	rawName: string,
	now: Date = new Date()
): AccountSummary {
	return updateAccount(db, id, { name: rawName }, now);
}

export function archiveAccount(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): { account: AccountSummary; warning?: string } {
	const current = getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	db.prepare('UPDATE accounts SET archived = 1, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	const updated = getAccount(db, id)!;
	const warning =
		updated.balance !== 0
			? `Archived with a nonzero balance (CNY ${formatFen(updated.balance)}). Archiving does not zero the balance.`
			: undefined;
	return { account: updated, warning };
}

export function restoreAccount(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): AccountSummary {
	const current = getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	db.prepare('UPDATE accounts SET archived = 0, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getAccount(db, id)!;
}

export function deleteAccount(db: Database.Database, id: string): void {
	const current = getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	const txnCount = (
		db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?').get(id) as {
			n: number;
		}
	).n;
	const schCount = (
		db
			.prepare('SELECT COUNT(*) AS n FROM schedules WHERE account_id = ? OR to_account_id = ?')
			.get(id, id) as { n: number }
	).n;
	if (txnCount > 0 || schCount > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete an account with transaction entries or schedules; archive it instead.'
		);
	}
	db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
}

/**
 * TXN-07: Edit or remove the single opening_balance entry for an account.
 */
export function updateOpeningBalance(
	db: Database.Database,
	id: string,
	input: UpdateOpeningBalanceInput,
	now: Date = new Date()
): AccountSummary {
	const current = getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');
	if (current.archived) {
		throw new AppError('VALIDATION', 'Reopen this archived account before editing its entries');
	}

	const fieldErrors: Record<string, string> = {};
	const parsed = parseFen((input.openingBalance ?? '0').trim() || '0');
	if (!parsed.ok) {
		fieldErrors.openingBalance = parsed.error;
	}

	const date = (input.openingDate ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		fieldErrors.openingDate = 'Invalid calendar date (expected YYYY-MM-DD)';
	} else if (isFutureDate(date, now)) {
		fieldErrors.openingDate = 'Opening date cannot be in the future';
	}

	if (Object.keys(fieldErrors).length > 0 || !parsed.ok) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	if (parsed.fen !== 0) {
		const earliest = db
			.prepare(
				`SELECT MIN(date) AS min_date FROM transactions WHERE account_id = ? AND kind = 'ordinary'`
			)
			.get(id) as { min_date: string | null };
		if (earliest.min_date && date > earliest.min_date) {
			throw new AppError(
				'VALIDATION',
				`Opening date cannot be after the earliest ordinary entry (${earliest.min_date})`,
				{
					fieldErrors: {
						openingDate: `Must be on or before earliest entry (${earliest.min_date})`
					}
				}
			);
		}
	}

	const timestamp = now.toISOString();
	db.transaction(() => {
		const existing = db
			.prepare(
				`SELECT id FROM transactions WHERE account_id = ? AND kind = 'opening_balance' LIMIT 1`
			)
			.get(id) as { id: string } | undefined;

		if (parsed.fen === 0) {
			if (existing) {
				db.prepare('DELETE FROM transactions WHERE id = ?').run(existing.id);
			}
			return;
		}

		if (existing) {
			db.prepare(
				`UPDATE transactions SET date = ?, amount = ?, version = version + 1, updated_at = ? WHERE id = ?`
			).run(date, parsed.fen, timestamp, existing.id);
			db.prepare(`UPDATE transaction_lines SET amount = ? WHERE transaction_id = ?`).run(
				parsed.fen,
				existing.id
			);
		} else {
			const txnId = randomUUID();
			const lineId = randomUUID();
			db.prepare(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'opening_balance', NULL, NULL, 'reconciled', NULL, 1, ?, ?)`
			).run(txnId, id, date, parsed.fen, timestamp, timestamp);
			db.prepare(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`
			).run(lineId, txnId, parsed.fen);
		}
	})();

	return getAccount(db, id)!;
}
