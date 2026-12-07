import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
	AccountClass,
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
import { isOrdinary, summarize } from '../domain/activity.ts';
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
	/** Cursor encoded as `${date}|${id}` from a previous page's `nextCursor`. */
	cursor?: string;
}

interface TransactionHeaderRow {
	id: string;
	account_id: string;
	account_name: string;
	account_class: AccountClass;
	date: string;
	amount: number;
	kind: TransactionKind;
	payee_id: string | null;
	payee_name: string | null;
	notes: string | null;
	cleared: ClearedState;
	transfer_id: string | null;
	version: number;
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
		t.date,
		t.amount,
		t.kind,
		t.payee_id,
		p.name AS payee_name,
		t.notes,
		t.cleared,
		t.transfer_id,
		t.version
	FROM transactions t
	JOIN accounts a ON a.id = t.account_id
	LEFT JOIN payees p ON p.id = t.payee_id
`;

function hydrateTransactions(
	db: Database.Database,
	headers: TransactionHeaderRow[]
): TransactionView[] {
	if (headers.length === 0) return [];
	const txnIds = headers.map((h) => h.id);
	const placeholders = txnIds.map(() => '?').join(', ');

	const lineRows = db
		.prepare(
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
			 ORDER BY l.position ASC`
		)
		.all(...txnIds) as LineRow[];

	const lineIds = lineRows.map((l) => l.id);
	const tagsByLine = new Map<string, TagRef[]>();
	if (lineIds.length > 0) {
		const linePlaceholders = lineIds.map(() => '?').join(', ');
		const tagRows = db
			.prepare(
				`SELECT
					lt.line_id,
					tg.id AS tag_id,
					tg.name AS tag_name,
					tg.archived AS tag_archived
				 FROM line_tags lt
				 JOIN tags tg ON tg.id = lt.tag_id
				 WHERE lt.line_id IN (${linePlaceholders})
				 ORDER BY tg.name_normalized ASC`
			)
			.all(...lineIds) as LineTagRow[];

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
	const counterpartByTxnId = new Map<string, { accountId: string; accountName: string }>();
	if (transferIds.length > 0) {
		const trfPh = transferIds.map(() => '?').join(', ');
		const sides = db
			.prepare(
				`SELECT t.id, t.transfer_id, t.account_id, a.name AS account_name
				 FROM transactions t
				 JOIN accounts a ON a.id = t.account_id
				 WHERE t.transfer_id IN (${trfPh})`
			)
			.all(...transferIds) as {
			id: string;
			transfer_id: string;
			account_id: string;
			account_name: string;
		}[];
		for (const h of headers) {
			if (!h.transfer_id) continue;
			const other = sides.find((s) => s.transfer_id === h.transfer_id && s.id !== h.id);
			if (other) {
				counterpartByTxnId.set(h.id, {
					accountId: other.account_id,
					accountName: other.account_name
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

function validateAndPrepareOrdinary(
	db: Database.Database,
	input: CreateTransactionInput,
	now: Date,
	allowedArchivedCategories: Set<string>
): { date: string; signedFen: number; notes: string | null; lines: PreparedLine[] } {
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
		fieldErrors.date = 'Future dates are not allowed for recorded entries';
	}

	if (Object.keys(fieldErrors).length > 0 || !parsedTotal.ok) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	const account = db
		.prepare('SELECT id, archived FROM accounts WHERE id = ?')
		.get(input.accountId) as { id: string; archived: number } | undefined;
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

	const opening = db
		.prepare(
			`SELECT date FROM transactions WHERE account_id = ? AND kind = 'opening_balance' LIMIT 1`
		)
		.get(input.accountId) as { date: string } | undefined;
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
				// If user typed a positive amount without per-line direction, apply parent direction.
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

	// Validate categories exist (and are active unless already assigned on this edit).
	for (let i = 0; i < preparedLines.length; i++) {
		const catId = preparedLines[i].categoryId;
		if (!catId) continue;
		const cat = db.prepare('SELECT id, name, archived FROM categories WHERE id = ?').get(catId) as
			{ id: string; name: string; archived: number } | undefined;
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

function writeLinesAndTags(
	db: Database.Database,
	txnId: string,
	lines: PreparedLine[],
	allowedArchivedTags: Set<string>,
	now: Date
): void {
	const insertLine = db.prepare(
		`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
		 VALUES (?, ?, ?, ?, ?, ?)`
	);
	const insertLineTag = db.prepare(
		'INSERT OR IGNORE INTO line_tags (line_id, tag_id) VALUES (?, ?)'
	);

	lines.forEach((line, position) => {
		const resolvedTagIds = new Set<string>();
		for (const tagId of line.tagIds) {
			const tag = getTag(db, tagId);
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
			const { tag } = findOrCreateTag(db, rawName, now);
			resolvedTagIds.add(tag.id);
		}

		const lineId = randomUUID();
		insertLine.run(lineId, txnId, position, line.amount, line.categoryId, line.memo);
		for (const tagId of resolvedTagIds) {
			insertLineTag.run(lineId, tagId);
		}
	});
}

export function getTransaction(db: Database.Database, id: string): TransactionView | null {
	const header = db.prepare(`${SELECT_TRANSACTION_HEADERS} WHERE t.id = ?`).get(id) as
		TransactionHeaderRow | undefined;
	return header ? hydrateTransactions(db, [header])[0] : null;
}

export function createTransaction(
	db: Database.Database,
	input: CreateTransactionInput,
	now: Date = new Date(),
	hooks?: TransactionWriteHooks
): TransactionView {
	const { date, signedFen, notes, lines } = validateAndPrepareOrdinary(db, input, now, new Set());
	const txnId = randomUUID();
	const timestamp = now.toISOString();

	const initialCleared = input.cleared === 'cleared' ? 'cleared' : 'uncleared';

	db.transaction(() => {
		const payeeId = input.payee?.trim() ? findOrCreatePayee(db, input.payee, now).payee.id : null;

		db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'ordinary', ?, ?, ?, NULL, 1, ?, ?)`
		).run(
			txnId,
			input.accountId,
			date,
			signedFen,
			payeeId,
			notes,
			initialCleared,
			timestamp,
			timestamp
		);

		hooks?.afterHeaderWrite?.();

		writeLinesAndTags(db, txnId, lines, new Set(), now);

		// PAY-03: Remember last-used category for single-line entries.
		if (payeeId && lines.length === 1 && lines[0].categoryId) {
			db.prepare('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?').run(
				lines[0].categoryId,
				timestamp,
				payeeId
			);
		}
	})();

	return getTransaction(db, txnId)!;
}

export function updateTransaction(
	db: Database.Database,
	id: string,
	input: CreateTransactionInput,
	expectedVersion: number,
	now: Date = new Date(),
	hooks?: TransactionWriteHooks
): TransactionView {
	const current = getTransaction(db, id);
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

	const currentAccount = db
		.prepare('SELECT archived FROM accounts WHERE id = ?')
		.get(current.accountId) as { archived: number };
	if (currentAccount.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before changing its entries');
	}

	const existingCategoryIds = new Set(
		current.lines.map((l) => l.categoryId).filter((c): c is string => Boolean(c))
	);
	const existingTagIds = new Set(current.lines.flatMap((l) => l.tags.map((t) => t.id)));

	const { date, signedFen, notes, lines } = validateAndPrepareOrdinary(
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

	db.transaction(() => {
		let payeeId: string | null = null;
		const trimmedPayee = input.payee?.trim() ?? '';
		if (trimmedPayee) {
			// Allow keeping the existing payee even if it was archived later.
			if (
				current.payeeId &&
				current.payeeName &&
				current.payeeName.trim().normalize('NFC').toLowerCase() ===
					trimmedPayee.normalize('NFC').toLowerCase()
			) {
				payeeId = current.payeeId;
			} else {
				payeeId = findOrCreatePayee(db, trimmedPayee, now).payee.id;
			}
		}

		db.prepare(
			`UPDATE transactions
			 SET account_id = ?, date = ?, amount = ?, payee_id = ?, notes = ?, version = version + 1, updated_at = ?
			 WHERE id = ?`
		).run(input.accountId, date, signedFen, payeeId, notes, timestamp, id);

		db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(id);

		hooks?.afterHeaderWrite?.();

		writeLinesAndTags(db, id, lines, existingTagIds, now);

		if (payeeId && lines.length === 1 && lines[0].categoryId) {
			db.prepare('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?').run(
				lines[0].categoryId,
				timestamp,
				payeeId
			);
		}
	})();

	return getTransaction(db, id)!;
}

export function deleteTransaction(
	db: Database.Database,
	id: string,
	options?: { confirmReconciled?: boolean }
): void {
	const current = getTransaction(db, id);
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

	const account = db
		.prepare('SELECT archived FROM accounts WHERE id = ?')
		.get(current.accountId) as { archived: number };
	if (account.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before deleting its entries');
	}

	if (current.cleared === 'reconciled' && !options?.confirmReconciled) {
		throw new AppError(
			'RECONCILED_CONFIRMATION_REQUIRED',
			'This entry is reconciled. Deleting it will alter a reconciled balance. Confirm to proceed.'
		);
	}

	db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
}

/**
 * TXN-09 & REC-06: Update a transaction's cleared state (uncleared / cleared / reconciled).
 */
export function setTransactionCleared(
	db: Database.Database,
	id: string,
	cleared: ClearedState,
	now: Date = new Date()
): TransactionView {
	const current = getTransaction(db, id);
	if (!current) {
		throw new AppError('NOT_FOUND', 'Transaction not found');
	}
	if (current.kind === 'opening_balance') {
		throw new AppError('VALIDATION', 'Opening balance entries remain reconciled');
	}
	const account = db
		.prepare('SELECT archived FROM accounts WHERE id = ?')
		.get(current.accountId) as { archived: number };
	if (account.archived === 1) {
		throw new AppError('VALIDATION', 'Reopen this archived account before changing cleared state');
	}

	db.prepare('UPDATE transactions SET cleared = ?, updated_at = ? WHERE id = ?').run(
		cleared,
		now.toISOString(),
		id
	);
	return getTransaction(db, id)!;
}

export function listTransactions(
	db: Database.Database,
	filter: TransactionFilter = {}
): TransactionsResponse {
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

	// Line-level predicates (evaluated per line for splits, categories, tags, direction).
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
	const totalCount = (
		db
			.prepare(
				`SELECT COUNT(*) AS n
				 FROM transactions t
				 JOIN accounts a ON a.id = t.account_id
				 LEFT JOIN payees p ON p.id = t.payee_id
				 ${whereClause}`
			)
			.get(...txnParams) as { n: number }
	).n;

	// Cursor pagination on deterministic register order (t.date DESC, t.id DESC).
	const pageConditions = [...txnConditions];
	const pageParams = [...txnParams];
	if (filter.cursor) {
		const sep = filter.cursor.indexOf('|');
		if (sep === -1) {
			throw new AppError('VALIDATION', 'Invalid pagination cursor');
		}
		const cursorDate = filter.cursor.slice(0, sep);
		const cursorId = filter.cursor.slice(sep + 1);
		pageConditions.push('(t.date < ? OR (t.date = ? AND t.id < ?))');
		pageParams.push(cursorDate, cursorDate, cursorId);
	}
	const pageWhere = pageConditions.length > 0 ? `WHERE ${pageConditions.join(' AND ')}` : '';
	const limit =
		filter.limit !== undefined && Number.isInteger(filter.limit) && filter.limit > 0
			? Math.min(filter.limit, 200)
			: null;

	const headers = (
		limit !== null
			? db
					.prepare(
						`${SELECT_TRANSACTION_HEADERS}
						 ${pageWhere}
						 ORDER BY t.date DESC, t.id DESC
						 LIMIT ?`
					)
					.all(...pageParams, limit + 1)
			: db
					.prepare(
						`${SELECT_TRANSACTION_HEADERS}
						 ${pageWhere}
						 ORDER BY t.date DESC, t.id DESC`
					)
					.all(...pageParams)
	) as TransactionHeaderRow[];

	const hasMore = limit !== null && headers.length > limit;
	const pageHeaders = hasMore ? headers.slice(0, limit) : headers;
	const lastHeader = pageHeaders[pageHeaders.length - 1];
	const nextCursor = hasMore && lastHeader ? `${lastHeader.date}|${lastHeader.id}` : null;

	const transactions = hydrateTransactions(db, pageHeaders);

	// Activity summary ALWAYS aggregates the full matching ordinary set independent of paging (RPT-06).
	const summaryConditions = ["t.kind = 'ordinary'", ...headerConditions, ...lineConditions];
	const summaryParams = [...headerParams, ...lineParams];
	const needsPayeeJoin = Boolean(filter.q && filter.q.trim());
	const aggRow = db
		.prepare(
			`SELECT
				COUNT(l.id) AS line_count,
				COUNT(DISTINCT l.transaction_id) AS txn_count,
				COALESCE(SUM(CASE WHEN l.amount > 0 THEN l.amount ELSE 0 END), 0) AS money_in,
				COALESCE(SUM(CASE WHEN l.amount < 0 THEN -l.amount ELSE 0 END), 0) AS money_out
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 ${needsPayeeJoin ? 'LEFT JOIN payees p ON p.id = t.payee_id' : ''}
			 WHERE ${summaryConditions.join(' AND ')}`
		)
		.get(...summaryParams) as {
		line_count: number;
		txn_count: number;
		money_in: number;
		money_out: number;
	};

	const summary: ActivitySummary = {
		moneyIn: aggRow.money_in,
		moneyOut: aggRow.money_out,
		net: aggRow.money_in - aggRow.money_out,
		count: aggRow.line_count,
		transactionCount: aggRow.txn_count
	};

	void isOrdinary;
	void summarize;
	return { transactions, summary, totalCount, nextCursor, hasMore };
}

export function getTagDetail(
	db: Database.Database,
	tagId: string,
	filter: Omit<TransactionFilter, 'tagIds' | 'tagMode' | 'untagged'> = {}
): TagDetailResponse {
	const tag = getTag(db, tagId);
	if (!tag) {
		throw new AppError('NOT_FOUND', 'Tag not found');
	}
	const { transactions, summary } = listTransactions(db, {
		...filter,
		tagIds: [tagId],
		tagMode: 'any'
	});
	return { tag, summary, transactions };
}
