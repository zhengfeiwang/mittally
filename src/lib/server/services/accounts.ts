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
import { parseFen } from '../domain/money.ts';
import { validateEntityName } from '../domain/names.ts';
import { AppError } from './errors.ts';

export interface CreateAccountInput {
	name: string;
	class: AccountClass;
	type: AccountType;
	openingDate?: string;
	openingBalance?: string;
}

interface AccountRow {
	id: string;
	name: string;
	class: AccountClass;
	type: AccountType;
	archived: number;
	balance: number;
	cleared_balance: number;
	opening_date: string | null;
}

function toSummary(row: AccountRow): AccountSummary {
	return {
		id: row.id,
		name: row.name,
		class: row.class,
		type: row.type,
		archived: row.archived === 1,
		balance: row.balance,
		clearedBalance: row.cleared_balance,
		openingDate: row.opening_date
	};
}

const SELECT_ACCOUNT_SUMMARIES = `
	SELECT
		a.id,
		a.name,
		a.class,
		a.type,
		a.archived,
		COALESCE(SUM(t.amount), 0) AS balance,
		COALESCE(SUM(CASE WHEN t.cleared IN ('cleared', 'reconciled') THEN t.amount ELSE 0 END), 0) AS cleared_balance,
		MAX(CASE WHEN t.kind = 'opening_balance' THEN t.date END) AS opening_date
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
		.prepare('SELECT id FROM accounts WHERE name_normalized = ?')
		.get(nameResult.normalized);
	if (existing) {
		throw new AppError('CONFLICT', 'An account with this name already exists', {
			fieldErrors: { name: 'An account with this name already exists' }
		});
	}

	const accountId = randomUUID();
	const timestamp = now.toISOString();

	db.transaction(() => {
		db.prepare(
			`INSERT INTO accounts (id, name, name_normalized, class, type, archived, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
		).run(
			accountId,
			nameResult.display,
			nameResult.normalized,
			input.class,
			input.type,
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
