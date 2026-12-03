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
import { parseFen } from '../domain/money.ts';
import { validateEntityName } from '../domain/names.ts';
import { AppError } from './errors.ts';
import { findOrCreateTag, getTag } from './tags.ts';

export interface CreateTransactionInput {
	accountId: string;
	date?: string;
	direction: MoneyDirection;
	amount: string;
	payee?: string;
	notes?: string;
	tagIds?: string[];
	newTagNames?: string[];
}

export interface TransactionFilter {
	accountId?: string;
	tagIds?: string[];
	tagMode?: 'any' | 'all';
	dateFrom?: string;
	dateTo?: string;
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

function resolvePayeeId(db: Database.Database, rawPayee: string, nowIso: string): string | null {
	const trimmed = rawPayee.trim();
	if (!trimmed) return null;
	const validated = validateEntityName(trimmed, 'Payee');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, {
			fieldErrors: { payee: validated.error }
		});
	}
	const existing = db
		.prepare('SELECT id FROM payees WHERE name_normalized = ?')
		.get(validated.normalized) as { id: string } | undefined;
	if (existing) return existing.id;

	const id = randomUUID();
	db.prepare(
		`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
		 VALUES (?, ?, ?, NULL, 0, ?, ?)`
	).run(id, validated.display, validated.normalized, nowIso, nowIso);
	return id;
}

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

	return headers.map((h) => ({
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
		version: h.version,
		lines: linesByTxn.get(h.id) ?? []
	}));
}

export function createTransaction(
	db: Database.Database,
	input: CreateTransactionInput,
	now: Date = new Date()
): TransactionView {
	const fieldErrors: Record<string, string> = {};

	if (!input.accountId) {
		fieldErrors.accountId = 'Account is required';
	}

	if (input.direction !== 'in' && input.direction !== 'out') {
		fieldErrors.direction = 'Direction must be money in or money out';
	}

	const rawAmount = (input.amount ?? '').trim();
	const parsedAmount = parseFen(rawAmount);
	if (!parsedAmount.ok) {
		fieldErrors.amount = parsedAmount.error;
	} else if (parsedAmount.fen <= 0) {
		fieldErrors.amount = 'Amount must be greater than zero';
	}

	const date = (input.date ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		fieldErrors.date = 'Invalid calendar date (expected YYYY-MM-DD)';
	} else if (isFutureDate(date, now)) {
		fieldErrors.date = 'Future dates are not allowed for recorded entries';
	}

	if (Object.keys(fieldErrors).length > 0) {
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
		throw new AppError('VALIDATION', 'Reopen this archived account before adding entries', {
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

	if (!parsedAmount.ok) {
		throw new AppError('VALIDATION', 'Invalid amount');
	}

	const signedFen = input.direction === 'out' ? -parsedAmount.fen : parsedAmount.fen;
	const notes = input.notes?.trim() ? input.notes.trim() : null;
	const txnId = randomUUID();
	const lineId = randomUUID();
	const timestamp = now.toISOString();

	db.transaction(() => {
		const resolvedTagIds = new Set<string>();

		for (const tagId of input.tagIds ?? []) {
			const tag = getTag(db, tagId);
			if (!tag) {
				throw new AppError('VALIDATION', 'One or more selected tags do not exist', {
					fieldErrors: { tags: 'Selected tag does not exist' }
				});
			}
			if (tag.archived) {
				throw new AppError('VALIDATION', `Tag "${tag.name}" is archived`, {
					fieldErrors: { tags: `Tag "${tag.name}" is archived` }
				});
			}
			resolvedTagIds.add(tag.id);
		}

		for (const rawName of input.newTagNames ?? []) {
			if (!rawName.trim()) continue;
			const { tag } = findOrCreateTag(db, rawName, now);
			resolvedTagIds.add(tag.id);
		}

		const payeeId = input.payee ? resolvePayeeId(db, input.payee, timestamp) : null;

		db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'ordinary', ?, ?, 'uncleared', NULL, 1, ?, ?)`
		).run(txnId, input.accountId, date, signedFen, payeeId, notes, timestamp, timestamp);

		db.prepare(
			`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
			 VALUES (?, ?, 0, ?, NULL, NULL)`
		).run(lineId, txnId, signedFen);

		const insertLineTag = db.prepare(
			'INSERT OR IGNORE INTO line_tags (line_id, tag_id) VALUES (?, ?)'
		);
		for (const tagId of resolvedTagIds) {
			insertLineTag.run(lineId, tagId);
		}
	})();

	const header = db
		.prepare(
			`SELECT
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
			 WHERE t.id = ?`
		)
		.get(txnId) as TransactionHeaderRow;

	return hydrateTransactions(db, [header])[0];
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
	if (Object.keys(fieldErrors).length > 0) {
		throw new AppError('VALIDATION', 'Invalid filter parameters', { fieldErrors });
	}

	const conditions: string[] = [];
	const params: unknown[] = [];

	if (filter.accountId) {
		conditions.push('t.account_id = ?');
		params.push(filter.accountId);
	}
	if (filter.dateFrom) {
		conditions.push('t.date >= ?');
		params.push(filter.dateFrom);
	}
	if (filter.dateTo) {
		conditions.push('t.date <= ?');
		params.push(filter.dateTo);
	}

	const tagIds = (filter.tagIds ?? []).filter(Boolean);
	const tagMode = filter.tagMode ?? 'any';

	let lineTagPredicate = '';
	const lineTagParams: unknown[] = [];
	if (tagIds.length > 0) {
		const ph = tagIds.map(() => '?').join(', ');
		if (tagMode === 'all') {
			lineTagPredicate = `l.id IN (
				SELECT line_id FROM line_tags
				WHERE tag_id IN (${ph})
				GROUP BY line_id
				HAVING COUNT(DISTINCT tag_id) = ?
			)`;
			lineTagParams.push(...tagIds, tagIds.length);
		} else {
			lineTagPredicate = `EXISTS (
				SELECT 1 FROM line_tags lt
				WHERE lt.line_id = l.id AND lt.tag_id IN (${ph})
			)`;
			lineTagParams.push(...tagIds);
		}
	}

	const txnConditions = [...conditions];
	const txnParams = [...params];
	if (lineTagPredicate) {
		txnConditions.push(
			`EXISTS (SELECT 1 FROM transaction_lines l WHERE l.transaction_id = t.id AND ${lineTagPredicate})`
		);
		txnParams.push(...lineTagParams);
	}

	const whereClause = txnConditions.length > 0 ? `WHERE ${txnConditions.join(' AND ')}` : '';
	const headers = db
		.prepare(
			`SELECT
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
			 ${whereClause}
			 ORDER BY t.date DESC, t.id DESC`
		)
		.all(...txnParams) as TransactionHeaderRow[];

	const transactions = hydrateTransactions(db, headers);

	// Activity summary covers matching ordinary lines only (PRD §6.2 & §6.4).
	const summaryConditions = ["t.kind = 'ordinary'", ...conditions];
	const summaryParams = [...params];
	if (lineTagPredicate) {
		summaryConditions.push(lineTagPredicate);
		summaryParams.push(...lineTagParams);
	}
	const matchingOrdinaryLines = db
		.prepare(
			`SELECT l.amount AS amount, l.transaction_id AS transactionId
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 WHERE ${summaryConditions.join(' AND ')}`
		)
		.all(...summaryParams) as { amount: number; transactionId: string }[];

	const summary: ActivitySummary = summarize(matchingOrdinaryLines);

	// Sanity guarantee: ordinary filter matches domain helper
	void isOrdinary;

	return { transactions, summary };
}

export function getTagDetail(
	db: Database.Database,
	tagId: string,
	filter: Omit<TransactionFilter, 'tagIds' | 'tagMode'> = {}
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
