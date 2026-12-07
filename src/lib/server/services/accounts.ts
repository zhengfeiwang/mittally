import { randomUUID } from 'node:crypto';
import {
	ACCOUNT_TYPES_BY_CLASS,
	type AccountClass,
	type AccountSummary,
	type AccountsResponse,
	type AccountType
} from '../../types.ts';
import type { DbClient } from '../db/client.ts';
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
	created_at: string;
}

function toSummary(row: AccountRow): AccountSummary {
	const createdAtDate = new Date(row.created_at);
	const createdDate = Number.isNaN(createdAtDate.getTime())
		? row.created_at.slice(0, 10)
		: todayShanghai(createdAtDate);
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
		openingBalance: row.opening_balance,
		createdDate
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
		a.created_at,
		COALESCE(SUM(t.amount), 0) AS balance,
		COALESCE(SUM(CASE WHEN t.cleared IN ('cleared', 'reconciled') THEN t.amount ELSE 0 END), 0) AS cleared_balance,
		MAX(CASE WHEN t.kind = 'opening_balance' THEN t.date END) AS opening_date,
		COALESCE(SUM(CASE WHEN t.kind = 'opening_balance' THEN t.amount ELSE 0 END), 0) AS opening_balance
	FROM accounts a
	LEFT JOIN transactions t ON t.account_id = a.id
`;

export async function listAccounts(db: DbClient): Promise<AccountsResponse> {
	const rows = await db.query<AccountRow>(
		`${SELECT_ACCOUNT_SUMMARIES}
		 GROUP BY a.id
		 ORDER BY a.archived ASC, a.class ASC, a.name_normalized ASC`
	);

	const accounts = rows.map(toSummary);
	const combinedBalance = accounts.reduce((sum, account) => sum + account.balance, 0);
	return { accounts, combinedBalance, includesArchived: true };
}

export async function getAccount(db: DbClient, id: string): Promise<AccountSummary | null> {
	const row = await db.queryOne<AccountRow>(
		`${SELECT_ACCOUNT_SUMMARIES}
		 WHERE a.id = ?
		 GROUP BY a.id`,
		[id]
	);
	return row ? toSummary(row) : null;
}

export async function createAccount(
	db: DbClient,
	input: CreateAccountInput,
	now: Date = new Date()
): Promise<AccountSummary> {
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

	const existing = await db.queryOne<{ id: string }>(
		'SELECT id FROM accounts WHERE name_normalized = ? AND class = ? AND type = ?',
		[nameResult.normalized, input.class, input.type]
	);
	if (existing) {
		throw new AppError('CONFLICT', 'An account with this name and type already exists', {
			fieldErrors: { name: 'An account with this name and type already exists' }
		});
	}

	const accountId = randomUUID();
	const timestamp = now.toISOString();
	const notes = input.notes?.trim() ? input.notes.trim() : null;

	await db.transaction(async (tx) => {
		await tx.execute(
			`INSERT INTO accounts (id, name, name_normalized, class, type, notes, archived, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
			[
				accountId,
				nameResult.display,
				nameResult.normalized,
				input.class,
				input.type,
				notes,
				timestamp,
				timestamp
			]
		);

		if (parsedBalance.fen !== 0) {
			const txnId = randomUUID();
			const lineId = randomUUID();
			await tx.execute(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'opening_balance', NULL, NULL, 'reconciled', NULL, 1, ?, ?)`,
				[txnId, accountId, openingDate, parsedBalance.fen, timestamp, timestamp]
			);

			await tx.execute(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`,
				[lineId, txnId, parsedBalance.fen]
			);
		}
	});

	return (await getAccount(db, accountId))!;
}

export async function updateAccount(
	db: DbClient,
	id: string,
	input: UpdateAccountInput,
	now: Date = new Date()
): Promise<AccountSummary> {
	const current = await getAccount(db, id);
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
		const conflict = await db.queryOne<{ id: string }>(
			'SELECT id FROM accounts WHERE name_normalized = ? AND class = ? AND type = ? AND id <> ?',
			[nameResult.normalized, current.class, current.type, id]
		);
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

	await db.execute(
		'UPDATE accounts SET name = ?, name_normalized = ?, notes = ?, updated_at = ? WHERE id = ?',
		[nextName, nextNormalized, nextNotes, now.toISOString(), id]
	);

	return (await getAccount(db, id))!;
}

export async function renameAccount(
	db: DbClient,
	id: string,
	rawName: string,
	now: Date = new Date()
): Promise<AccountSummary> {
	return updateAccount(db, id, { name: rawName }, now);
}

export async function archiveAccount(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<{ account: AccountSummary; warning?: string }> {
	const current = await getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	await db.execute('UPDATE accounts SET archived = 1, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	const updated = (await getAccount(db, id))!;
	const warning =
		updated.balance !== 0
			? `Archived with a nonzero balance (CNY ${formatFen(updated.balance)}). Archiving does not zero the balance.`
			: undefined;
	return { account: updated, warning };
}

export async function restoreAccount(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<AccountSummary> {
	const current = await getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	await db.execute('UPDATE accounts SET archived = 0, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	return (await getAccount(db, id))!;
}

export async function deleteAccount(db: DbClient, id: string): Promise<void> {
	const current = await getAccount(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Account not found');

	const txnCount = (await db.queryOne<{ n: number }>(
		'SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?',
		[id]
	))!.n;
	const schCount = (await db.queryOne<{ n: number }>(
		'SELECT COUNT(*) AS n FROM schedules WHERE account_id = ? OR to_account_id = ?',
		[id, id]
	))!.n;
	if (txnCount > 0 || schCount > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete an account with transaction entries or schedules; archive it instead.'
		);
	}
	await db.execute('DELETE FROM accounts WHERE id = ?', [id]);
}

/**
 * TXN-07: Edit or remove the single opening_balance entry for an account.
 */
export async function updateOpeningBalance(
	db: DbClient,
	id: string,
	input: UpdateOpeningBalanceInput,
	now: Date = new Date()
): Promise<AccountSummary> {
	const current = await getAccount(db, id);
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
		const earliest = (await db.queryOne<{ min_date: string | null }>(
			`SELECT MIN(date) AS min_date FROM transactions WHERE account_id = ? AND kind = 'ordinary'`,
			[id]
		))!;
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
	await db.transaction(async (tx) => {
		const existing = await tx.queryOne<{ id: string }>(
			`SELECT id FROM transactions WHERE account_id = ? AND kind = 'opening_balance' LIMIT 1`,
			[id]
		);

		if (parsed.fen === 0) {
			if (existing) {
				await tx.execute('DELETE FROM transactions WHERE id = ?', [existing.id]);
			}
			return;
		}

		if (existing) {
			await tx.execute(
				`UPDATE transactions SET date = ?, amount = ?, version = version + 1, updated_at = ? WHERE id = ?`,
				[date, parsed.fen, timestamp, existing.id]
			);
			await tx.execute(`UPDATE transaction_lines SET amount = ? WHERE transaction_id = ?`, [
				parsed.fen,
				existing.id
			]);
		} else {
			const txnId = randomUUID();
			const lineId = randomUUID();
			await tx.execute(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'opening_balance', NULL, NULL, 'reconciled', NULL, 1, ?, ?)`,
				[txnId, id, date, parsed.fen, timestamp, timestamp]
			);
			await tx.execute(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`,
				[lineId, txnId, parsed.fen]
			);
		}
	});

	return (await getAccount(db, id))!;
}
