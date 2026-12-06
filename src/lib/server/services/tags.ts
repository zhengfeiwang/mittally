import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TagRef, TagWithSummary } from '../../types.ts';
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

export function listTags(db: Database.Database, includeArchived = true): TagWithSummary[] {
	const where = includeArchived ? '' : 'WHERE tg.archived = 0';
	const rows = db
		.prepare(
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
		)
		.all() as TagSummaryRow[];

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

export function getTag(db: Database.Database, id: string): TagRef | null {
	const row = db.prepare('SELECT id, name, archived FROM tags WHERE id = ?').get(id) as
		TagRow | undefined;
	return row ? toTagRef(row) : null;
}

/**
 * Find an existing tag by case-insensitive normalized name or create a new one (TAG-01/TAG-02).
 * Rejects assigning an archived tag (TAG-09).
 */
export function findOrCreateTag(
	db: Database.Database,
	rawName: string,
	now: Date = new Date()
): { tag: TagRef; created: boolean } {
	const validated = validateTagName(rawName);
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, {
			fieldErrors: { name: validated.error }
		});
	}

	const existing = db
		.prepare('SELECT id, name, archived FROM tags WHERE name_normalized = ?')
		.get(validated.normalized) as TagRow | undefined;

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
	db.prepare(
		`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
		 VALUES (?, ?, ?, 0, ?, ?)`
	).run(id, validated.display, validated.normalized, timestamp, timestamp);

	return {
		tag: { id, name: validated.display, archived: false },
		created: true
	};
}

/** TAG-08: Rename without changing IDs or memberships; reject collisions (never silently merge). */
export function renameTag(
	db: Database.Database,
	id: string,
	rawName: string,
	now: Date = new Date()
): TagRef {
	const current = getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');

	const validated = validateTagName(rawName);
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const conflict = db
		.prepare('SELECT id FROM tags WHERE name_normalized = ? AND id <> ?')
		.get(validated.normalized, id);
	if (conflict) {
		throw new AppError('CONFLICT', 'Another tag already uses this name', {
			fieldErrors: { name: 'Another tag already uses this name' }
		});
	}

	db.prepare('UPDATE tags SET name = ?, name_normalized = ?, updated_at = ? WHERE id = ?').run(
		validated.display,
		validated.normalized,
		now.toISOString(),
		id
	);

	return getTag(db, id)!;
}

export function archiveTag(db: Database.Database, id: string, now: Date = new Date()): TagRef {
	const current = getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');
	db.prepare('UPDATE tags SET archived = 1, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getTag(db, id)!;
}

export function restoreTag(db: Database.Database, id: string, now: Date = new Date()): TagRef {
	const current = getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');
	db.prepare('UPDATE tags SET archived = 0, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getTag(db, id)!;
}

/** TAG-10: Delete only unused tags. Used tags must be archived or unassigned first. */
export function deleteTag(db: Database.Database, id: string): void {
	const current = getTag(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Tag not found');

	const usedInLines = (
		db.prepare('SELECT COUNT(*) AS n FROM line_tags WHERE tag_id = ?').get(id) as { n: number }
	).n;
	const usedInSchedules = (
		db.prepare('SELECT COUNT(*) AS n FROM schedule_line_tags WHERE tag_id = ?').get(id) as {
			n: number;
		}
	).n;
	if (usedInLines > 0 || usedInSchedules > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete a tag with existing memberships; archive it or remove it from entries first.'
		);
	}
	db.prepare('DELETE FROM tags WHERE id = ?').run(id);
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
export function bulkUpdateTags(
	db: Database.Database,
	input: BulkTagInput
): { affectedTransactionCount: number; affectedLineCount: number } {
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

	db.transaction(() => {
		for (const tagId of addTagIds) {
			const tag = getTag(db, tagId);
			if (!tag) {
				throw new AppError('VALIDATION', 'One or more tags to add do not exist');
			}
			if (tag.archived) {
				throw new AppError('VALIDATION', `Tag "${tag.name}" is archived and cannot be assigned`);
			}
		}

		// Resolve selected transactions, expanding transfers to include both sides.
		const ph = uniqueTxnIds.map(() => '?').join(', ');
		const selected = db
			.prepare(`SELECT id, kind, transfer_id FROM transactions WHERE id IN (${ph})`)
			.all(...uniqueTxnIds) as { id: string; kind: string; transfer_id: string | null }[];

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
			const tph = [...transferIds].map(() => '?').join(', ');
			const pairRows = db
				.prepare(`SELECT id FROM transactions WHERE transfer_id IN (${tph})`)
				.all(...transferIds) as { id: string }[];
			for (const row of pairRows) {
				targetTxnIds.add(row.id);
			}
		}

		if (targetTxnIds.size === 0) {
			return;
		}

		const resolvedIds = [...targetTxnIds];
		const rph = resolvedIds.map(() => '?').join(', ');
		const lines = db
			.prepare(`SELECT id FROM transaction_lines WHERE transaction_id IN (${rph})`)
			.all(...resolvedIds) as { id: string }[];

		const insertStmt = db.prepare(
			'INSERT OR IGNORE INTO line_tags (line_id, tag_id) VALUES (?, ?)'
		);
		const deleteStmt = db.prepare('DELETE FROM line_tags WHERE line_id = ? AND tag_id = ?');

		for (const line of lines) {
			for (const tagId of addTagIds) {
				insertStmt.run(line.id, tagId);
			}
			for (const tagId of removeTagIds) {
				deleteStmt.run(line.id, tagId);
			}
		}

		affectedTransactionCount = resolvedIds.length;
		affectedLineCount = lines.length;
	})();

	return { affectedTransactionCount, affectedLineCount };
}
