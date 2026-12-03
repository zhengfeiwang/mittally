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
