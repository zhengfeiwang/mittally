import { randomUUID } from 'node:crypto';
import type {
	AccountClass,
	AccountType,
	ActivitySummary,
	ClearedState,
	MoneyDirection,
	TagDetailResponse,
	TagRef,
	TransactionKind,
	TransactionLineView,
	TransactionsResponse,
	TransactionView
} from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { isFutureDate, isValidDate, todayShanghai } from '../domain/dates.ts';
import { formatFen, parseFen } from '../domain/money.ts';
import { AppError } from './errors.ts';
import { findOrCreatePayee } from './payees.ts';
import { findOrCreateTag, getTag } from './tags.ts';

export interface TransactionLineInput {
	/** Direction of this line. Defaults to the parent transaction's direction when omitted. */
	direction?: MoneyDirection;
	/** Positive decimal string (or signed if direction is omitted). */
	amount: string;
	categoryId?: string | null;
	memo?: string | null;
	tagIds?: string[];
	newTagNames?: string[];
}

export interface CreateTransactionInput {
	accountId: string;
	date?: string;
	direction: MoneyDirection;
	amount: string;
	payee?: string;
	notes?: string;
	/** Single-line shorthand (used when `lines` is omitted). */
	categoryId?: string | null;
	tagIds?: string[];
	newTagNames?: string[];
	/** Split lines (SPL-01..03). When provided, line amounts must sum to the transaction total. */
	lines?: TransactionLineInput[];
	/** Initial cleared state on creation (defaults to 'uncleared'). */
	cleared?: 'uncleared' | 'cleared';
	/** REC-06: Required when editing amount, date, or account of a reconciled entry. */
	confirmReconciled?: boolean;
}

export interface TransactionWriteHooks {
	/** Test-only hook invoked inside the transaction after writing the header, before lines. */
	afterHeaderWrite?: () => void;
}

export interface TransactionFilter {
	accountId?: string;
	accountIds?: string[];
	categoryId?: string;
	payeeId?: string;
	tagIds?: string[];
	tagMode?: 'any' | 'all';
	untagged?: boolean;
	direction?: MoneyDirection;
	cleared?: ClearedState;
	q?: string;
	dateFrom?: string;
	dateTo?: string;
	/** Cursor pagination: page size (optional; returns all when omitted). */
	limit?: number;
	/** Opaque pagination cursor from a previous page's `nextCursor`. */
	cursor?: string;
}

interface TransactionCursor {
	d: string;
	pn: string | null;
	cn: string | null;
	c: string;
	id: string;
}

function encodeTransactionCursor(header: TransactionHeaderRow): string {
	const payload: TransactionCursor = {
		d: header.date,
		pn: header.payee_name_normalized,
		cn: header.category_name_normalized,
		c: header.created_at,
		id: header.id
	};
	return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeTransactionCursor(raw: string): TransactionCursor {
	try {
		const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
		if (
			parsed &&
			typeof parsed === 'object' &&
			typeof (parsed as TransactionCursor).d === 'string' &&
			((parsed as TransactionCursor).pn === null ||
				typeof (parsed as TransactionCursor).pn === 'string') &&
			((parsed as TransactionCursor).cn === null ||
				typeof (parsed as TransactionCursor).cn === 'string') &&
			typeof (parsed as TransactionCursor).c === 'string' &&
			typeof (parsed as TransactionCursor).id === 'string'
		) {
			return parsed as TransactionCursor;
		}
	} catch {
		// Fall through to validation error.
	}
	throw new AppError('VALIDATION', 'Invalid pagination cursor');
}

interface TransactionHeaderRow {
	id: string;
	account_id: string;
	account_name: string;
	account_class: AccountClass;
	account_type: AccountType;
	date: string;
	amount: number;
	kind: TransactionKind;
	payee_id: string | null;
	payee_name: string | null;
	payee_name_normalized: string | null;
	category_name_normalized: string | null;
	notes: string | null;
	cleared: ClearedState;
	transfer_id: string | null;
	version: number;
	created_at: string;
}

interface LineRow {
	id: string;
	transaction_id: string;
	position: number;
	amount: number;
	category_id: string | null;
	category_name: string | null;
	memo: string | null;
}

interface LineTagRow {
	line_id: string;
	tag_id: string;
	tag_name: string;
	tag_archived: number;
}

const SELECT_TRANSACTION_HEADERS = `
	SELECT
		t.id,
		t.account_id,
		a.name AS account_name,
		a.class AS account_class,
		a.type AS account_type,
		t.date,
		t.amount,
		t.kind,
		t.payee_id,
		p.name AS payee_name,
		p.name_normalized AS payee_name_normalized,
		c0.name_normalized AS category_name_normalized,
		t.notes,
		t.cleared,
		t.transfer_id,
		t.version,
		t.created_at
	FROM transactions t
	JOIN accounts a ON a.id = t.account_id
	LEFT JOIN payees p ON p.id = t.payee_id
	LEFT JOIN transaction_lines l0 ON l0.transaction_id = t.id AND l0.position = 0
	LEFT JOIN categories c0 ON c0.id = l0.category_id
`;

async function hydrateTransactions(
	db: DbClient,
	headers: TransactionHeaderRow[]
): Promise<TransactionView[]> {
	if (headers.length === 0) return [];
	const txnIds = headers.map((h) => h.id);
	const placeholders = txnIds.map(() => '?').join(', ');

	const lineRows = await db.query<LineRow>(
		`SELECT
			l.id,
			l.transaction_id,
			l.position,
			l.amount,
			l.category_id,
			c.name AS category_name,
			l.memo
		 FROM transaction_lines l
		 LEFT JOIN categories c ON c.id = l.category_id
		 WHERE l.transaction_id IN (${placeholders})
		 ORDER BY l.position ASC`,
		txnIds
	);

	const lineIds = lineRows.map((l) => l.id);
	const tagsByLine = new Map<string, TagRef[]>();
	if (lineIds.length > 0) {
		const linePlaceholders = lineIds.map(() => '?').join(', ');
		const tagRows = await db.query<LineTagRow>(
			`SELECT
				lt.line_id,
				tg.id AS tag_id,
				tg.name AS tag_name,
				tg.archived AS tag_archived
			 FROM line_tags lt
			 JOIN tags tg ON tg.id = lt.tag_id
			 WHERE lt.line_id IN (${linePlaceholders})
			 ORDER BY tg.name_normalized ASC`,
			lineIds
		);

		for (const row of tagRows) {
			const list = tagsByLine.get(row.line_id) ?? [];
			list.push({ id: row.tag_id, name: row.tag_name, archived: row.tag_archived === 1 });
			tagsByLine.set(row.line_id, list);
		}
	}

	const linesByTxn = new Map<string, TransactionLineView[]>();
	for (const line of lineRows) {
		const list = linesByTxn.get(line.transaction_id) ?? [];
		list.push({
			id: line.id,
			position: line.position,
			amount: line.amount,
			categoryId: line.category_id,
			categoryName: line.category_name,
			memo: line.memo,
			tags: tagsByLine.get(line.id) ?? []
		});
		linesByTxn.set(line.transaction_id, list);
	}

	const transferIds = Array.from(
		new Set(headers.map((h) => h.transfer_id).filter((id): id is string => id !== null))
	);
	const counterpartByTxnId = new Map<
		string,
		{ accountId: string; accountName: string; accountType: AccountType }
	>();
	if (transferIds.length > 0) {
		const trfPh = transferIds.map(() => '?').join(', ');
		const sides = await db.query<{
			id: string;
			transfer_id: string;
			account_id: string;
			account_name: string;
			account_type: AccountType;
		}>(
			`SELECT t.id, t.transfer_id, t.account_id, a.name AS account_name, a.type AS account_type
			 FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 WHERE t.transfer_id IN (${trfPh})`,
			transferIds
		);
		for (const h of headers) {
			if (!h.transfer_id) continue;
			const other = sides.find((s) => s.transfer_id === h.transfer_id && s.id !== h.id);
			if (other) {
				counterpartByTxnId.set(h.id, {
					accountId: other.account_id,
					accountName: other.account_name,
					accountType: other.account_type
				});
			}
		}
	}

	return headers.map((h) => {
		const cp = counterpartByTxnId.get(h.id);
		return {
			id: h.id,
			accountId: h.account_id,
			accountName: h.account_name,
			accountClass: h.account_class,
			accountType: h.account_type,
			date: h.date,
			amount: h.amount,
			kind: h.kind,
			payeeId: h.payee_id,
			payeeName: h.payee_name,
			notes: h.notes,
			cleared: h.cleared,
			transferId: h.transfer_id,
			counterpartAccountId: cp?.accountId ?? null,
			counterpartAccountName: cp?.accountName ?? null,
			counterpartAccountType: cp?.accountType ?? null,
			version: h.version,
			lines: linesByTxn.get(h.id) ?? []
		};
	});
}

interface PreparedLine {
	amount: number;
	categoryId: string | null;
	memo: string | null;
	tagIds: string[];
	newTagNames: string[];
}

async function validateAndPrepareOrdinary(
	db: DbClient,
	input: CreateTransactionInput,
	now: Date,
	allowedArchivedCategories: Set<string>
): Promise<{
	date: string;
	signedFen: number;
	notes: string | null;
	lines: PreparedLine[];
}> {
	const fieldErrors: Record<string, string> = {};

	if (!input.accountId) {
		fieldErrors.accountId = 'Account is required';
	}

	if (input.direction !== 'in' && input.direction !== 'out') {
		fieldErrors.direction = 'Direction must be money in or money out';
	}

	const parsedTotal = parseFen((input.amount ?? '').trim());
	if (!parsedTotal.ok) {
		fieldErrors.amount = parsedTotal.error;
	} else if (parsedTotal.fen <= 0) {
		fieldErrors.amount = 'Amount must be greater than zero';
	}

	const date = (input.date ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		fieldErrors.date = 'Invalid calendar date (expected YYYY-MM-DD)';
	} else if (isFutureDate(date, now)) {
		fieldErrors.date = 'Future dates are not allowed for recorded transactions';
	}

	if (Object.keys(fieldErrors).length > 0 || !parsedTotal.ok) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	const account = await db.queryOne<{ id: string; archived: number }>(
		'SELECT id, archived FROM accounts WHERE id = ?',
		[input.accountId]
	);
	if (!account) {
		throw new AppError('VALIDATION', 'Selected account does not exist', {
			fieldErrors: { accountId: 'Selected account does not exist' }
		});
	}
	if (account.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before changing its entries', {
			fieldErrors: { accountId: 'Account is archived' }
		});
	}

	const opening = await db.queryOne<{ date: string }>(
		`SELECT date FROM transactions WHERE account_id = ? AND kind = 'opening_balance' LIMIT 1`,
		[input.accountId]
	);
	if (opening && date < opening.date) {
		throw new AppError(
			'VALIDATION',
			`Date cannot be before the account's opening date (${opening.date})`,
			{
				fieldErrors: {
					date: `Date cannot be before the opening date (${opening.date})`
				}
			}
		);
	}

	const signedFen = input.direction === 'out' ? -parsedTotal.fen : parsedTotal.fen;

	let preparedLines: PreparedLine[];
	if (input.lines && input.lines.length > 0) {
		preparedLines = [];
		let sum = 0;
		for (let i = 0; i < input.lines.length; i++) {
			const line = input.lines[i];
			const parsedLine = parseFen((line.amount ?? '').trim());
			if (!parsedLine.ok) {
				fieldErrors[`lines.${i}.amount`] = parsedLine.error;
				continue;
			}
			let lineFen: number;
			if (line.direction) {
				if (parsedLine.fen <= 0) {
					fieldErrors[`lines.${i}.amount`] = 'Line amount must be greater than zero';
					continue;
				}
				lineFen = line.direction === 'out' ? -parsedLine.fen : parsedLine.fen;
			} else {
				if (parsedLine.fen === 0) {
					fieldErrors[`lines.${i}.amount`] = 'Line amount cannot be zero';
					continue;
				}
				lineFen =
					parsedLine.fen > 0 && !line.amount.trim().startsWith('+')
						? input.direction === 'out'
							? -parsedLine.fen
							: parsedLine.fen
						: parsedLine.fen;
			}
			sum += lineFen;
			preparedLines.push({
				amount: lineFen,
				categoryId: line.categoryId || null,
				memo: line.memo?.trim() ? line.memo.trim() : null,
				tagIds: line.tagIds ?? [],
				newTagNames: line.newTagNames ?? []
			});
		}

		if (Object.keys(fieldErrors).length > 0) {
			throw new AppError('VALIDATION', 'Please fix the split line errors', { fieldErrors });
		}

		if (sum !== signedFen) {
			const remaining = signedFen - sum;
			throw new AppError(
				'VALIDATION',
				`Split lines must add up to the transaction total (remaining: CNY ${formatFen(remaining)})`,
				{
					fieldErrors: {
						lines: `Lines do not sum to total (remaining: CNY ${formatFen(remaining)})`
					}
				}
			);
		}
	} else {
		preparedLines = [
			{
				amount: signedFen,
				categoryId: input.categoryId || null,
				memo: null,
				tagIds: input.tagIds ?? [],
				newTagNames: input.newTagNames ?? []
			}
		];
	}

	for (let i = 0; i < preparedLines.length; i++) {
		const catId = preparedLines[i].categoryId;
		if (!catId) continue;
		const cat = await db.queryOne<{ id: string; name: string; archived: number }>(
			'SELECT id, name, archived FROM categories WHERE id = ?',
			[catId]
		);
		if (!cat) {
			throw new AppError('VALIDATION', 'Selected category does not exist', {
				fieldErrors: { categoryId: 'Selected category does not exist' }
			});
		}
		if (cat.archived === 1 && !allowedArchivedCategories.has(cat.id)) {
			throw new AppError('VALIDATION', `Category "${cat.name}" is archived`, {
				fieldErrors: { categoryId: `Category "${cat.name}" is archived` }
			});
		}
	}

	const notes = input.notes?.trim() ? input.notes.trim() : null;
	return { date, signedFen, notes, lines: preparedLines };
}

async function writeLinesAndTags(
	db: DbClient,
	txnId: string,
	lines: PreparedLine[],
	allowedArchivedTags: Set<string>,
	now: Date
): Promise<void> {
	const insertLineSql = `INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
		 VALUES (?, ?, ?, ?, ?, ?)`;
	const insertLineTagSql =
		'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

	for (let position = 0; position < lines.length; position++) {
		const line = lines[position];
		const resolvedTagIds = new Set<string>();
		for (const tagId of line.tagIds) {
			const tag = await getTag(db, tagId);
			if (!tag) {
				throw new AppError('VALIDATION', 'One or more selected tags do not exist', {
					fieldErrors: { tags: 'Selected tag does not exist' }
				});
			}
			if (tag.archived && !allowedArchivedTags.has(tag.id)) {
				throw new AppError('VALIDATION', `Tag "${tag.name}" is archived`, {
					fieldErrors: { tags: `Tag "${tag.name}" is archived` }
				});
			}
			resolvedTagIds.add(tag.id);
		}
		for (const rawName of line.newTagNames) {
			if (!rawName.trim()) continue;
			const { tag } = await findOrCreateTag(db, rawName, now);
			resolvedTagIds.add(tag.id);
		}

		const lineId = randomUUID();
		await db.execute(insertLineSql, [
			lineId,
			txnId,
			position,
			line.amount,
			line.categoryId,
			line.memo
		]);
		for (const tagId of resolvedTagIds) {
			await db.execute(insertLineTagSql, [lineId, tagId]);
		}
	}
}

export async function getTransaction(db: DbClient, id: string): Promise<TransactionView | null> {
	const header = await db.queryOne<TransactionHeaderRow>(
		`${SELECT_TRANSACTION_HEADERS} WHERE t.id = ?`,
		[id]
	);
	return header ? (await hydrateTransactions(db, [header]))[0] : null;
}

export async function createTransaction(
	db: DbClient,
	input: CreateTransactionInput,
	now: Date = new Date(),
	hooks?: TransactionWriteHooks
): Promise<TransactionView> {
	const { date, signedFen, notes, lines } = await validateAndPrepareOrdinary(
		db,
		input,
		now,
		new Set()
	);
	const txnId = randomUUID();
	const timestamp = now.toISOString();
	const initialCleared = input.cleared === 'cleared' ? 'cleared' : 'uncleared';

	await db.transaction(async (tx) => {
		const payeeId = input.payee?.trim()
			? (await findOrCreatePayee(tx, input.payee, now)).payee.id
			: null;

		await tx.execute(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'ordinary', ?, ?, ?, NULL, 1, ?, ?)`,
			[
				txnId,
				input.accountId,
				date,
				signedFen,
				payeeId,
				notes,
				initialCleared,
				timestamp,
				timestamp
			]
		);

		hooks?.afterHeaderWrite?.();

		await writeLinesAndTags(tx, txnId, lines, new Set(), now);

		// PAY-03: Remember last-used category for single-line entries.
		if (payeeId && lines.length === 1 && lines[0].categoryId) {
			await tx.execute('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?', [
				lines[0].categoryId,
				timestamp,
				payeeId
			]);
		}
	});

	return (await getTransaction(db, txnId))!;
}

export async function updateTransaction(
	db: DbClient,
	id: string,
	input: CreateTransactionInput,
	expectedVersion: number,
	now: Date = new Date(),
	hooks?: TransactionWriteHooks
): Promise<TransactionView> {
	const current = await getTransaction(db, id);
	if (!current) {
		throw new AppError('NOT_FOUND', 'Transaction not found');
	}
	if (current.kind === 'transfer') {
		throw new AppError(
			'VALIDATION',
			'Transfers must be edited through the transfer operation so both sides stay linked.'
		);
	}
	if (current.kind !== 'ordinary') {
		throw new AppError('VALIDATION', `Cannot edit ${current.kind} entries here.`);
	}
	if (current.version !== expectedVersion) {
		throw new AppError(
			'CONFLICT',
			'This transaction was modified elsewhere. Reload and review before saving.',
			{ current }
		);
	}

	const currentAccount = (await db.queryOne<{ archived: number }>(
		'SELECT archived FROM accounts WHERE id = ?',
		[current.accountId]
	))!;
	if (currentAccount.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before changing its entries');
	}

	const existingCategoryIds = new Set(
		current.lines.map((l) => l.categoryId).filter((c): c is string => Boolean(c))
	);
	const existingTagIds = new Set(current.lines.flatMap((l) => l.tags.map((t) => t.id)));

	const { date, signedFen, notes, lines } = await validateAndPrepareOrdinary(
		db,
		input,
		now,
		existingCategoryIds
	);

	// REC-06: Changing amount, date, or account of a reconciled entry requires explicit confirmation.
	if (
		current.cleared === 'reconciled' &&
		!input.confirmReconciled &&
		(signedFen !== current.amount || date !== current.date || input.accountId !== current.accountId)
	) {
		throw new AppError(
			'RECONCILED_CONFIRMATION_REQUIRED',
			'This entry is reconciled. Changing its amount, date, or account will alter a reconciled balance. Confirm to proceed.'
		);
	}

	const timestamp = now.toISOString();

	await db.transaction(async (tx) => {
		let payeeId: string | null = null;
		const trimmedPayee = input.payee?.trim() ?? '';
		if (trimmedPayee) {
			if (
				current.payeeId &&
				current.payeeName &&
				current.payeeName.trim().normalize('NFC').toLowerCase() ===
					trimmedPayee.normalize('NFC').toLowerCase()
			) {
				payeeId = current.payeeId;
			} else {
				payeeId = (await findOrCreatePayee(tx, trimmedPayee, now)).payee.id;
			}
		}

		await tx.execute(
			`UPDATE transactions
			 SET account_id = ?, date = ?, amount = ?, payee_id = ?, notes = ?, version = version + 1, updated_at = ?
			 WHERE id = ?`,
			[input.accountId, date, signedFen, payeeId, notes, timestamp, id]
		);

		await tx.execute('DELETE FROM transaction_lines WHERE transaction_id = ?', [id]);

		hooks?.afterHeaderWrite?.();

		await writeLinesAndTags(tx, id, lines, existingTagIds, now);

		if (payeeId && lines.length === 1 && lines[0].categoryId) {
			await tx.execute('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?', [
				lines[0].categoryId,
				timestamp,
				payeeId
			]);
		}
	});

	return (await getTransaction(db, id))!;
}

export async function deleteTransaction(
	db: DbClient,
	id: string,
	options?: { confirmReconciled?: boolean }
): Promise<void> {
	const current = await getTransaction(db, id);
	if (!current) {
		throw new AppError('NOT_FOUND', 'Transaction not found');
	}
	if (current.kind === 'transfer') {
		throw new AppError(
			'VALIDATION',
			'Transfers must be deleted through the transfer operation so both sides are removed.'
		);
	}
	if (current.kind === 'opening_balance') {
		throw new AppError(
			'VALIDATION',
			'Edit or zero the opening balance through the account opening-balance action.'
		);
	}

	const account = (await db.queryOne<{ archived: number }>(
		'SELECT archived FROM accounts WHERE id = ?',
		[current.accountId]
	))!;
	if (account.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before deleting its entries');
	}

	if (current.cleared === 'reconciled' && !options?.confirmReconciled) {
		throw new AppError(
			'RECONCILED_CONFIRMATION_REQUIRED',
			'This entry is reconciled. Deleting it will alter a reconciled balance. Confirm to proceed.'
		);
	}

	await db.execute('DELETE FROM transactions WHERE id = ?', [id]);
}

/**
 * TXN-09 & REC-06: Update a transaction's cleared state (uncleared / cleared / reconciled).
 */
export async function setTransactionCleared(
	db: DbClient,
	id: string,
	cleared: ClearedState,
	now: Date = new Date()
): Promise<TransactionView> {
	const current = await getTransaction(db, id);
	if (!current) {
		throw new AppError('NOT_FOUND', 'Transaction not found');
	}
	if (current.kind === 'opening_balance') {
		throw new AppError('VALIDATION', 'Opening balance entries remain reconciled');
	}
	const account = (await db.queryOne<{ archived: number }>(
		'SELECT archived FROM accounts WHERE id = ?',
		[current.accountId]
	))!;
	if (account.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before changing cleared state');
	}

	await db.execute('UPDATE transactions SET cleared = ?, updated_at = ? WHERE id = ?', [
		cleared,
		now.toISOString(),
		id
	]);
	return (await getTransaction(db, id))!;
}

export async function listTransactions(
	db: DbClient,
	filter: TransactionFilter = {}
): Promise<TransactionsResponse> {
	const fieldErrors: Record<string, string> = {};
	if (filter.dateFrom && !isValidDate(filter.dateFrom)) {
		fieldErrors.dateFrom = 'Invalid start date';
	}
	if (filter.dateTo && !isValidDate(filter.dateTo)) {
		fieldErrors.dateTo = 'Invalid end date';
	}
	if (filter.dateFrom && filter.dateTo && filter.dateFrom > filter.dateTo) {
		fieldErrors.dateTo = 'End date must be on or after start date';
	}
	const tagIds = [...new Set((filter.tagIds ?? []).filter(Boolean))];
	if (filter.untagged && tagIds.length > 0) {
		fieldErrors.tags = 'Untagged filter cannot be combined with selected tags';
	}
	if (Object.keys(fieldErrors).length > 0) {
		throw new AppError('VALIDATION', 'Invalid filter parameters', { fieldErrors });
	}

	const headerConditions: string[] = [];
	const headerParams: unknown[] = [];

	const accountIds = [
		...new Set([...(filter.accountIds ?? []), ...(filter.accountId ? [filter.accountId] : [])])
	].filter(Boolean);
	if (accountIds.length > 0) {
		const ph = accountIds.map(() => '?').join(', ');
		headerConditions.push(`t.account_id IN (${ph})`);
		headerParams.push(...accountIds);
	}
	if (filter.payeeId) {
		headerConditions.push('t.payee_id = ?');
		headerParams.push(filter.payeeId);
	}
	if (filter.dateFrom) {
		headerConditions.push('t.date >= ?');
		headerParams.push(filter.dateFrom);
	}
	if (filter.dateTo) {
		headerConditions.push('t.date <= ?');
		headerParams.push(filter.dateTo);
	}
	if (filter.cleared) {
		headerConditions.push('t.cleared = ?');
		headerParams.push(filter.cleared);
	}
	if (filter.q && filter.q.trim()) {
		const pattern = `%${filter.q.trim().toLowerCase()}%`;
		headerConditions.push(
			"(LOWER(COALESCE(p.name, '')) LIKE ? OR LOWER(COALESCE(t.notes, '')) LIKE ?)"
		);
		headerParams.push(pattern, pattern);
	}

	const lineConditions: string[] = [];
	const lineParams: unknown[] = [];

	if (filter.categoryId === 'uncategorized') {
		lineConditions.push('l.category_id IS NULL');
	} else if (filter.categoryId) {
		lineConditions.push('l.category_id = ?');
		lineParams.push(filter.categoryId);
	}

	if (filter.direction === 'in') {
		lineConditions.push('l.amount > 0');
	} else if (filter.direction === 'out') {
		lineConditions.push('l.amount < 0');
	}

	const tagMode = filter.tagMode ?? 'any';
	if (filter.untagged) {
		lineConditions.push('NOT EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id)');
	} else if (tagIds.length > 0) {
		if (tagMode === 'all') {
			for (const tid of tagIds) {
				lineConditions.push(
					'EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id AND lt.tag_id = ?)'
				);
				lineParams.push(tid);
			}
		} else {
			const ph = tagIds.map(() => '?').join(', ');
			lineConditions.push(`EXISTS (
				SELECT 1 FROM line_tags lt
				WHERE lt.line_id = l.id AND lt.tag_id IN (${ph})
			)`);
			lineParams.push(...tagIds);
		}
	}

	const txnConditions = [...headerConditions];
	const txnParams = [...headerParams];
	if (lineConditions.length > 0) {
		txnConditions.push(
			`EXISTS (SELECT 1 FROM transaction_lines l WHERE l.transaction_id = t.id AND ${lineConditions.join(' AND ')})`
		);
		txnParams.push(...lineParams);
	}

	const whereClause = txnConditions.length > 0 ? `WHERE ${txnConditions.join(' AND ')}` : '';
	const totalCount = (await db.queryOne<{ n: number }>(
		`SELECT COUNT(*) AS n
			 FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 LEFT JOIN payees p ON p.id = t.payee_id
			 ${whereClause}`,
		txnParams
	))!.n;

	const pageConditions = [...txnConditions];
	const pageParams = [...txnParams];
	if (filter.cursor) {
		const { d, pn, cn, c, id } = decodeTransactionCursor(filter.cursor);
		const afterTimeSql = '(t.created_at < ? OR (t.created_at = ? AND t.id < ?))';
		const afterTimeParams: unknown[] = [c, c, id];

		const afterCatSql =
			cn !== null
				? `(c0.name_normalized IS NULL OR c0.name_normalized > ? OR (c0.name_normalized = ? AND ${afterTimeSql}))`
				: `(c0.name_normalized IS NULL AND ${afterTimeSql})`;
		const afterCatParams: unknown[] =
			cn !== null ? [cn, cn, ...afterTimeParams] : [...afterTimeParams];

		const afterPayeeSql =
			pn !== null
				? `(p.name_normalized IS NULL OR p.name_normalized > ? OR (p.name_normalized = ? AND ${afterCatSql}))`
				: `(p.name_normalized IS NULL AND ${afterCatSql})`;
		const afterPayeeParams: unknown[] =
			pn !== null ? [pn, pn, ...afterCatParams] : [...afterCatParams];

		pageConditions.push(`(t.date < ? OR (t.date = ? AND ${afterPayeeSql}))`);
		pageParams.push(d, d, ...afterPayeeParams);
	}
	const pageWhere = pageConditions.length > 0 ? `WHERE ${pageConditions.join(' AND ')}` : '';
	const limit =
		filter.limit !== undefined && Number.isInteger(filter.limit) && filter.limit > 0
			? Math.min(filter.limit, 200)
			: null;

	const orderBy = `ORDER BY
		t.date DESC,
		CASE WHEN p.name_normalized IS NULL THEN 1 ELSE 0 END ASC,
		COALESCE(p.name_normalized, '') ASC,
		CASE WHEN c0.name_normalized IS NULL THEN 1 ELSE 0 END ASC,
		COALESCE(c0.name_normalized, '') ASC,
		t.created_at DESC,
		t.id DESC`;

	const headers =
		limit !== null
			? await db.query<TransactionHeaderRow>(
					`${SELECT_TRANSACTION_HEADERS}
					 ${pageWhere}
					 ${orderBy}
					 LIMIT ?`,
					[...pageParams, limit + 1]
				)
			: await db.query<TransactionHeaderRow>(
					`${SELECT_TRANSACTION_HEADERS}
					 ${pageWhere}
					 ${orderBy}`,
					pageParams
				);

	const hasMore = limit !== null && headers.length > limit;
	const pageHeaders = hasMore ? headers.slice(0, limit) : headers;
	const lastHeader = pageHeaders[pageHeaders.length - 1];
	const nextCursor = hasMore && lastHeader ? encodeTransactionCursor(lastHeader) : null;

	const transactions = await hydrateTransactions(db, pageHeaders);

	// Activity summary ALWAYS aggregates the full matching ordinary set independent of paging (RPT-06).
	const summaryConditions = ["t.kind = 'ordinary'", ...headerConditions, ...lineConditions];
	const summaryParams = [...headerParams, ...lineParams];
	const needsPayeeJoin = Boolean(filter.q && filter.q.trim());
	const aggRow = (await db.queryOne<{
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	}>(
		`SELECT
			COUNT(l.id) AS line_count,
			COUNT(DISTINCT l.transaction_id) AS txn_count,
			COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
			COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
		 FROM transaction_lines l
		 JOIN transactions t ON t.id = l.transaction_id
		 ${needsPayeeJoin ? 'LEFT JOIN payees p ON p.id = t.payee_id' : ''}
		 WHERE ${summaryConditions.join(' AND ')}`,
		summaryParams
	))!;

	const summary: ActivitySummary = {
		moneyIn: aggRow.money_in,
		moneyOut: aggRow.money_out,
		net: aggRow.money_in - aggRow.money_out,
		count: aggRow.line_count,
		transactionCount: aggRow.txn_count
	};

	return { transactions, summary, totalCount, nextCursor, hasMore };
}

export async function getTagDetail(
	db: DbClient,
	tagId: string,
	filter: Omit<TransactionFilter, 'tagIds' | 'tagMode' | 'untagged'> = {}
): Promise<TagDetailResponse> {
	const tag = await getTag(db, tagId);
	if (!tag) {
		throw new AppError('NOT_FOUND', 'Tag not found');
	}
	const { transactions, summary } = await listTransactions(db, {
		...filter,
		tagIds: [tagId],
		tagMode: 'any'
	});
	return { tag, summary, transactions };
}
