import { randomUUID } from 'node:crypto';
import type { TagRef, TagWithSummary } from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { validateTagName } from '../domain/names.ts';
import { AppError } from './errors.ts';

interface TagRow {
	id: string;
	name: string;
	archived: number;
}

interface TagSummaryRow extends TagRow {
	usage_count: number;
	line_count: number;
	txn_count: number;
	money_in: number;
	money_out: number;
}

function toTagRef(row: TagRow): TagRef {
	return {
		id: row.id,
		name: row.name,
		archived: row.archived === 1
	};
}

export async function listTags(db: DbClient, includeArchived = true): Promise<TagWithSummary[]> {
	const where = includeArchived ? '' : 'WHERE tg.archived = 0';
	const rows = await db.query<TagSummaryRow>(
		`SELECT
			tg.id,
			tg.name,
			tg.archived,
			(
				(SELECT COUNT(*) FROM line_tags lt WHERE lt.tag_id = tg.id) +
				(SELECT COUNT(*) FROM schedule_line_tags slt WHERE slt.tag_id = tg.id)
			) AS usage_count,
			COUNT(ord.line_id) AS line_count,
			COUNT(DISTINCT ord.transaction_id) AS txn_count,
			COALESCE(SUM(CASE WHEN ord.amount > 0 THEN ord.amount ELSE 0 END), 0) AS money_in,
			COALESCE(SUM(CASE WHEN ord.amount < 0 THEN -ord.amount ELSE 0 END), 0) AS money_out
		 FROM tags tg
		 LEFT JOIN (
			SELECT lt.tag_id, l.id AS line_id, l.transaction_id, l.amount
			FROM line_tags lt
			JOIN transaction_lines l ON l.id = lt.line_id
			JOIN transactions t ON t.id = l.transaction_id
			WHERE t.kind = 'ordinary'
		 ) ord ON ord.tag_id = tg.id
		 ${where}
		 GROUP BY tg.id
		 ORDER BY tg.archived ASC, tg.name_normalized ASC`
	);

	return rows.map((row) => ({
		...toTagRef(row),
		usageCount: row.usage_count,
		summary: {
			count: row.line_count,
			transactionCount: row.txn_count,
			moneyIn: row.money_in,
			moneyOut: row.money_out,
			net: row.money_in - row.money_out
		}
	}));
}

export async function getTag(db: DbClient, id: string): Promise<TagRef | null> {
	const row = await db.queryOne<TagRow>('SELECT id, name, archived FROM tags WHERE id = ?', [id]);
	return row ? toTagRef(row) : null;
}

/**
 * Find an existing tag by case-insensitive normalized name or create a new one (TAG-01/TAG-02).
 * Rejects assigning an archived tag (TAG-09).
 */
export async function findOrCreateTag(
	db: DbClient,
	rawName: string,
	now: Date = new Date()
): Promise<{ tag: TagRef; created: boolean }> {
	const validated = validateTagName(rawName);
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, {
			fieldErrors: { name: validated.error }
		});
	}

	const existing = await db.queryOne<TagRow>(
		'SELECT id, name, archived FROM tags WHERE name_normalized = ?',
		[validated.normalized]
	);

	if (existing) {
		if (existing.archived === 1) {
			throw new AppError(
				'VALIDATION',
				`Tag "${existing.name}" is archived. Restore it before assigning it to new entries.`,
				{ fieldErrors: { name: `Tag "${existing.name}" is archived` } }
			);
		}
		return { tag: toTagRef(existing), created: false };
	}

	const id = randomUUID();
	const timestamp = now.toISOString();
	await db.execute(
		`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
		 VALUES (?, ?, ?, 0, ?, ?)`,
		[id, validated.display, validated.normalized, timestamp, timestamp]
	);

	return {
		tag: { id, name: validated.display, archived: false },
		created: true
	};
}

/** TAG-08: Rename without changing IDs or memberships; reject collisions (never silently merge). */
export async function renameTag(
	db: DbClient,
	id: string,
	rawName: string,
	now: Date = new Date()
): Promise<TagRef> {
	const current = await getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');

	const validated = validateTagName(rawName);
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const conflict = await db.queryOne<{ id: string }>(
		'SELECT id FROM tags WHERE name_normalized = ? AND id <> ?',
		[validated.normalized, id]
	);
	if (conflict) {
		throw new AppError('CONFLICT', 'Another tag already uses this name', {
			fieldErrors: { name: 'Another tag already uses this name' }
		});
	}

	await db.execute('UPDATE tags SET name = ?, name_normalized = ?, updated_at = ? WHERE id = ?', [
		validated.display,
		validated.normalized,
		now.toISOString(),
		id
	]);

	return (await getTag(db, id))!;
}

export async function archiveTag(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<TagRef> {
	const current = await getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');
	await db.execute('UPDATE tags SET archived = 1, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	return (await getTag(db, id))!;
}

export async function restoreTag(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<TagRef> {
	const current = await getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');
	await db.execute('UPDATE tags SET archived = 0, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	return (await getTag(db, id))!;
}

/** TAG-10: Delete only unused tags. Used tags must be archived or unassigned first. */
export async function deleteTag(db: DbClient, id: string): Promise<void> {
	const current = await getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');

	const usedInLines = (await db.queryOne<{ n: number }>(
		'SELECT COUNT(*) AS n FROM line_tags WHERE tag_id = ?',
		[id]
	))!.n;
	const usedInSchedules = (await db.queryOne<{ n: number }>(
		'SELECT COUNT(*) AS n FROM schedule_line_tags WHERE tag_id = ?',
		[id]
	))!.n;
	if (usedInLines > 0 || usedInSchedules > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete a tag with existing memberships; archive it or remove it from entries first.'
		);
	}
	await db.execute('DELETE FROM tags WHERE id = ?', [id]);
}

export interface BulkTagInput {
	transactionIds: string[];
	addTagIds?: string[];
	removeTagIds?: string[];
}

/**
 * TAG-07: Bulk add/remove tags on selected transactions.
 * Applies to every line of each selected transaction.
 * If either side of a transfer is selected, applies to both sides of the pair once.
 */
export async function bulkUpdateTags(
	db: DbClient,
	input: BulkTagInput
): Promise<{ affectedTransactionCount: number; affectedLineCount: number }> {
	const uniqueTxnIds = [...new Set(input.transactionIds.filter(Boolean))];
	if (uniqueTxnIds.length === 0) {
		throw new AppError('VALIDATION', 'Select at least one transaction', {
			fieldErrors: { transactionIds: 'Select at least one transaction' }
		});
	}

	const addTagIds = [...new Set((input.addTagIds ?? []).filter(Boolean))];
	const removeTagIds = [...new Set((input.removeTagIds ?? []).filter(Boolean))];
	if (addTagIds.length === 0 && removeTagIds.length === 0) {
		throw new AppError('VALIDATION', 'Choose at least one tag to add or remove');
	}

	let affectedTransactionCount = 0;
	let affectedLineCount = 0;

	await db.transaction(async (tx) => {
		for (const tagId of addTagIds) {
			const tag = await getTag(tx, tagId);
			if (!tag) {
				throw new AppError('VALIDATION', 'One or more tags to add do not exist');
			}
			if (tag.archived) {
				throw new AppError('VALIDATION', `Tag "${tag.name}" is archived and cannot be assigned`);
			}
		}

		// Resolve selected transactions, expanding transfers to include both sides.
		const ph = uniqueTxnIds.map(() => '?').join(', ');
		const selected = await tx.query<{ id: string; kind: string; transfer_id: string | null }>(
			`SELECT id, kind, transfer_id FROM transactions WHERE id IN (${ph})`,
			uniqueTxnIds
		);

		const targetTxnIds = new Set<string>();
		const transferIds = new Set<string>();
		for (const row of selected) {
			if (row.kind === 'opening_balance' || row.kind === 'adjustment') {
				continue; // openings and adjustments carry no tags (PRD §7)
			}
			targetTxnIds.add(row.id);
			if (row.kind === 'transfer' && row.transfer_id) {
				transferIds.add(row.transfer_id);
			}
		}

		if (transferIds.size > 0) {
			const tIds = [...transferIds];
			const tph = tIds.map(() => '?').join(', ');
			const pairRows = await tx.query<{ id: string }>(
				`SELECT id FROM transactions WHERE transfer_id IN (${tph})`,
				tIds
			);
			for (const row of pairRows) {
				targetTxnIds.add(row.id);
			}
		}

		if (targetTxnIds.size === 0) {
			return;
		}

		const resolvedIds = [...targetTxnIds];
		const rph = resolvedIds.map(() => '?').join(', ');
		const lines = await tx.query<{ id: string }>(
			`SELECT id FROM transaction_lines WHERE transaction_id IN (${rph})`,
			resolvedIds
		);

		for (const line of lines) {
			for (const tagId of addTagIds) {
				await tx.execute(
					'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
					[line.id, tagId]
				);
			}
			for (const tagId of removeTagIds) {
				await tx.execute('DELETE FROM line_tags WHERE line_id = ? AND tag_id = ?', [
					line.id,
					tagId
				]);
			}
		}

		affectedTransactionCount = resolvedIds.length;
		affectedLineCount = lines.length;
	});

	return { affectedTransactionCount, affectedLineCount };
}
