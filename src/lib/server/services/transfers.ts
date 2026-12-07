import { randomUUID } from 'node:crypto';
import type { TagRef, TransferView } from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { isFutureDate, isValidDate, todayShanghai } from '../domain/dates.ts';
import { parseFen } from '../domain/money.ts';
import { AppError } from './errors.ts';
import { findOrCreateTag, getTag } from './tags.ts';

export interface TransferInput {
	fromAccountId: string;
	toAccountId: string;
	date?: string;
	amount: string;
	notes?: string;
	tagIds?: string[];
	newTagNames?: string[];
	cleared?: 'uncleared' | 'cleared';
	confirmReconciled?: boolean;
}

export interface TransferWriteHooks {
	/** Test-only hook invoked between writing the two transfer sides to verify atomicity. */
	afterFirstSideWrite?: () => void;
}

interface TransferSideRow {
	id: string;
	account_id: string;
	account_name: string;
	account_archived: number;
	date: string;
	amount: number;
	notes: string | null;
	cleared: string;
	version: number;
	line_id: string;
}

async function loadTransferSides(db: DbClient, transferId: string): Promise<TransferSideRow[]> {
	return db.query<TransferSideRow>(
		`SELECT
			t.id,
			t.account_id,
			a.name AS account_name,
			a.archived AS account_archived,
			t.date,
			t.amount,
			t.notes,
			t.cleared,
			t.version,
			l.id AS line_id
		 FROM transactions t
		 JOIN accounts a ON a.id = t.account_id
		 JOIN transaction_lines l ON l.transaction_id = t.id AND l.position = 0
		 WHERE t.transfer_id = ? AND t.kind = 'transfer'
		 ORDER BY t.amount ASC`,
		[transferId]
	);
}

async function loadLineTags(db: DbClient, lineId: string): Promise<TagRef[]> {
	const rows = await db.query<{ id: string; name: string; archived: number }>(
		`SELECT tg.id, tg.name, tg.archived
		 FROM line_tags lt
		 JOIN tags tg ON tg.id = lt.tag_id
		 WHERE lt.line_id = ?
		 ORDER BY tg.name_normalized ASC`,
		[lineId]
	);
	return rows.map((r) => ({ id: r.id, name: r.name, archived: r.archived === 1 }));
}

export async function getTransfer(db: DbClient, transferId: string): Promise<TransferView | null> {
	const sides = await loadTransferSides(db, transferId);
	if (sides.length !== 2) return null;
	const [fromSide, toSide] = sides; // ORDER BY amount ASC: negative first, positive second
	return {
		transferId,
		date: fromSide.date,
		amount: toSide.amount,
		fromAccountId: fromSide.account_id,
		fromAccountName: fromSide.account_name,
		toAccountId: toSide.account_id,
		toAccountName: toSide.account_name,
		notes: fromSide.notes,
		tags: await loadLineTags(db, fromSide.line_id),
		version: fromSide.version,
		fromTransactionId: fromSide.id,
		toTransactionId: toSide.id
	};
}

async function validateTransferInput(
	db: DbClient,
	input: TransferInput,
	now: Date
): Promise<{ fen: number; date: string; notes: string | null }> {
	const fieldErrors: Record<string, string> = {};

	if (!input.fromAccountId) {
		fieldErrors.fromAccountId = 'Source account is required';
	}
	if (!input.toAccountId) {
		fieldErrors.toAccountId = 'Destination account is required';
	}
	if (input.fromAccountId && input.toAccountId && input.fromAccountId === input.toAccountId) {
		fieldErrors.toAccountId = 'Source and destination accounts must be different';
	}

	const parsed = parseFen((input.amount ?? '').trim());
	if (!parsed.ok) {
		fieldErrors.amount = parsed.error;
	} else if (parsed.fen <= 0) {
		fieldErrors.amount = 'Transfer amount must be greater than zero';
	}

	const date = (input.date ?? '').trim() || todayShanghai(now);
	if (!isValidDate(date)) {
		fieldErrors.date = 'Invalid calendar date (expected YYYY-MM-DD)';
	} else if (isFutureDate(date, now)) {
		fieldErrors.date = 'Future dates are not allowed for transfers';
	}

	if (Object.keys(fieldErrors).length > 0 || !parsed.ok) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	for (const [field, accId] of [
		['fromAccountId', input.fromAccountId],
		['toAccountId', input.toAccountId]
	] as const) {
		const acc = await db.queryOne<{ id: string; archived: number }>(
			'SELECT id, archived FROM accounts WHERE id = ?',
			[accId]
		);
		if (!acc) {
			throw new AppError('VALIDATION', 'Selected account does not exist', {
				fieldErrors: { [field]: 'Selected account does not exist' }
			});
		}
		if (acc.archived === 1) {
			throw new AppError('VALIDATION', 'Reopen archived accounts before transferring', {
				fieldErrors: { [field]: 'Account is archived' }
			});
		}
	}

	const notes = input.notes?.trim() ? input.notes.trim() : null;
	return { fen: parsed.fen, date, notes };
}

async function resolveTransferTags(
	db: DbClient,
	tagIds: string[] | undefined,
	newTagNames: string[] | undefined,
	allowedArchivedIds: Set<string>,
	now: Date
): Promise<Set<string>> {
	const resolved = new Set<string>();
	for (const tagId of tagIds ?? []) {
		const tag = await getTag(db, tagId);
		if (!tag) {
			throw new AppError('VALIDATION', 'One or more selected tags do not exist', {
				fieldErrors: { tags: 'Selected tag does not exist' }
			});
		}
		if (tag.archived && !allowedArchivedIds.has(tag.id)) {
			throw new AppError('VALIDATION', `Tag "${tag.name}" is archived`, {
				fieldErrors: { tags: `Tag "${tag.name}" is archived` }
			});
		}
		resolved.add(tag.id);
	}
	for (const rawName of newTagNames ?? []) {
		if (!rawName.trim()) continue;
		const { tag } = await findOrCreateTag(db, rawName, now);
		resolved.add(tag.id);
	}
	return resolved;
}

export async function createTransfer(
	db: DbClient,
	input: TransferInput,
	now: Date = new Date(),
	hooks?: TransferWriteHooks
): Promise<TransferView> {
	const { fen, date, notes } = await validateTransferInput(db, input, now);
	const transferId = randomUUID();
	const fromTxnId = randomUUID();
	const toTxnId = randomUUID();
	const fromLineId = randomUUID();
	const toLineId = randomUUID();
	const ts = now.toISOString();

	const initialCleared = input.cleared === 'cleared' ? 'cleared' : 'uncleared';

	await db.transaction(async (tx) => {
		const tags = await resolveTransferTags(tx, input.tagIds, input.newTagNames, new Set(), now);

		const insertTxnSql = `INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'transfer', NULL, ?, ?, ?, 1, ?, ?)`;
		const insertLineSql = `INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
			 VALUES (?, ?, 0, ?, NULL, NULL)`;
		const insertTagSql =
			'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

		await tx.execute(insertTxnSql, [
			fromTxnId,
			input.fromAccountId,
			date,
			-fen,
			notes,
			initialCleared,
			transferId,
			ts,
			ts
		]);
		await tx.execute(insertLineSql, [fromLineId, fromTxnId, -fen]);
		for (const tagId of tags) await tx.execute(insertTagSql, [fromLineId, tagId]);

		hooks?.afterFirstSideWrite?.();

		await tx.execute(insertTxnSql, [
			toTxnId,
			input.toAccountId,
			date,
			fen,
			notes,
			initialCleared,
			transferId,
			ts,
			ts
		]);
		await tx.execute(insertLineSql, [toLineId, toTxnId, fen]);
		for (const tagId of tags) await tx.execute(insertTagSql, [toLineId, tagId]);
	});

	return (await getTransfer(db, transferId))!;
}

export async function updateTransfer(
	db: DbClient,
	transferId: string,
	input: TransferInput,
	expectedVersion: number,
	now: Date = new Date(),
	hooks?: TransferWriteHooks
): Promise<TransferView> {
	const sides = await loadTransferSides(db, transferId);
	if (sides.length !== 2) {
		throw new AppError('NOT_FOUND', 'Transfer not found');
	}
	const [fromSide, toSide] = sides;
	if (fromSide.account_archived === 1 || toSide.account_archived === 1) {
		throw new AppError('VALIDATION', 'Reopen archived accounts before editing a transfer');
	}
	if (fromSide.version !== expectedVersion) {
		throw new AppError(
			'CONFLICT',
			'This transfer was modified elsewhere. Reload and review before saving.',
			{ current: await getTransfer(db, transferId) }
		);
	}

	const { fen, date, notes } = await validateTransferInput(db, input, now);
	const hasReconciledSide = fromSide.cleared === 'reconciled' || toSide.cleared === 'reconciled';
	if (
		hasReconciledSide &&
		!input.confirmReconciled &&
		(fen !== toSide.amount ||
			date !== fromSide.date ||
			input.fromAccountId !== fromSide.account_id ||
			input.toAccountId !== toSide.account_id)
	) {
		throw new AppError(
			'RECONCILED_CONFIRMATION_REQUIRED',
			'One or both sides of this transfer are reconciled. Confirm to alter a reconciled balance.'
		);
	}
	const existingTags = new Set((await loadLineTags(db, fromSide.line_id)).map((t) => t.id));
	const ts = now.toISOString();

	await db.transaction(async (tx) => {
		const tags = await resolveTransferTags(tx, input.tagIds, input.newTagNames, existingTags, now);

		const updateTxnSql = `UPDATE transactions
			 SET account_id = ?, date = ?, amount = ?, notes = ?, version = version + 1, updated_at = ?
			 WHERE id = ?`;
		const updateLineSql = 'UPDATE transaction_lines SET amount = ? WHERE id = ?';
		const clearTagsSql = 'DELETE FROM line_tags WHERE line_id = ?';
		const insertTagSql =
			'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

		await tx.execute(updateTxnSql, [input.fromAccountId, date, -fen, notes, ts, fromSide.id]);
		await tx.execute(updateLineSql, [-fen, fromSide.line_id]);
		await tx.execute(clearTagsSql, [fromSide.line_id]);
		for (const tagId of tags) await tx.execute(insertTagSql, [fromSide.line_id, tagId]);

		hooks?.afterFirstSideWrite?.();

		await tx.execute(updateTxnSql, [input.toAccountId, date, fen, notes, ts, toSide.id]);
		await tx.execute(updateLineSql, [fen, toSide.line_id]);
		await tx.execute(clearTagsSql, [toSide.line_id]);
		for (const tagId of tags) await tx.execute(insertTagSql, [toSide.line_id, tagId]);
	});

	return (await getTransfer(db, transferId))!;
}

export async function deleteTransfer(
	db: DbClient,
	transferId: string,
	options?: { confirmReconciled?: boolean }
): Promise<void> {
	const sides = await loadTransferSides(db, transferId);
	if (sides.length === 0) {
		throw new AppError('NOT_FOUND', 'Transfer not found');
	}
	if (sides.some((s) => s.account_archived === 1)) {
		throw new AppError('VALIDATION', 'Reopen archived accounts before deleting a transfer');
	}
	if (sides.some((s) => s.cleared === 'reconciled') && !options?.confirmReconciled) {
		throw new AppError(
			'RECONCILED_CONFIRMATION_REQUIRED',
			'One or both sides of this transfer are reconciled. Confirm to delete.'
		);
	}
	await db.transaction(async (tx) => {
		await tx.execute("DELETE FROM transactions WHERE transfer_id = ? AND kind = 'transfer'", [
			transferId
		]);
	});
}
