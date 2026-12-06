import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CategorySummary } from '../../types.ts';
import { validateEntityName } from '../domain/names.ts';
import { AppError } from './errors.ts';

interface CategoryRow {
	id: string;
	name: string;
	archived: number;
	usage_count: number;
	line_count: number;
	txn_count: number;
	money_in: number;
	money_out: number;
}

const SELECT_CATEGORIES = `
	SELECT
		c.id,
		c.name,
		c.archived,
		(
			(SELECT COUNT(*) FROM transaction_lines l WHERE l.category_id = c.id) +
			(SELECT COUNT(*) FROM schedule_lines sl WHERE sl.category_id = c.id)
		) AS usage_count,
		COUNT(ord.line_id) AS line_count,
		COUNT(DISTINCT ord.transaction_id) AS txn_count,
		COALESCE(SUM(CASE WHEN ord.amount > 0 THEN ord.amount ELSE 0 END), 0) AS money_in,
		COALESCE(SUM(CASE WHEN ord.amount < 0 THEN -ord.amount ELSE 0 END), 0) AS money_out
	FROM categories c
	LEFT JOIN (
		SELECT l.category_id, l.id AS line_id, l.transaction_id, l.amount
		FROM transaction_lines l
		JOIN transactions t ON t.id = l.transaction_id
		WHERE t.kind = 'ordinary'
	) ord ON ord.category_id = c.id
`;

function toSummary(row: CategoryRow): CategorySummary {
	return {
		id: row.id,
		name: row.name,
		archived: row.archived === 1,
		usageCount: row.usage_count,
		summary: {
			count: row.line_count,
			transactionCount: row.txn_count,
			moneyIn: row.money_in,
			moneyOut: row.money_out,
			net: row.money_in - row.money_out
		}
	};
}

export function listCategories(db: Database.Database, includeArchived = true): CategorySummary[] {
	const where = includeArchived ? '' : 'WHERE c.archived = 0';
	const rows = db
		.prepare(
			`${SELECT_CATEGORIES}
			 ${where}
			 GROUP BY c.id
			 ORDER BY c.archived ASC, c.name_normalized ASC`
		)
		.all() as CategoryRow[];
	return rows.map(toSummary);
}

export function getCategory(db: Database.Database, id: string): CategorySummary | null {
	const row = db
		.prepare(
			`${SELECT_CATEGORIES}
			 WHERE c.id = ?
			 GROUP BY c.id`
		)
		.get(id) as CategoryRow | undefined;
	return row ? toSummary(row) : null;
}

export function createCategory(
	db: Database.Database,
	rawName: string,
	now: Date = new Date()
): CategorySummary {
	const validated = validateEntityName(rawName ?? '', 'Category name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}
	const existing = db
		.prepare('SELECT id FROM categories WHERE name_normalized = ?')
		.get(validated.normalized);
	if (existing) {
		throw new AppError('CONFLICT', 'A category with this name already exists', {
			fieldErrors: { name: 'A category with this name already exists' }
		});
	}

	const id = randomUUID();
	const ts = now.toISOString();
	db.prepare(
		`INSERT INTO categories (id, name, name_normalized, archived, created_at, updated_at)
		 VALUES (?, ?, ?, 0, ?, ?)`
	).run(id, validated.display, validated.normalized, ts, ts);

	return getCategory(db, id)!;
}

export function renameCategory(
	db: Database.Database,
	id: string,
	rawName: string,
	now: Date = new Date()
): CategorySummary {
	const current = getCategory(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Category not found');

	const validated = validateEntityName(rawName ?? '', 'Category name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const conflict = db
		.prepare('SELECT id FROM categories WHERE name_normalized = ? AND id <> ?')
		.get(validated.normalized, id);
	if (conflict) {
		throw new AppError('CONFLICT', 'Another category already uses this name', {
			fieldErrors: { name: 'Another category already uses this name' }
		});
	}

	db.prepare(
		'UPDATE categories SET name = ?, name_normalized = ?, updated_at = ? WHERE id = ?'
	).run(validated.display, validated.normalized, now.toISOString(), id);

	return getCategory(db, id)!;
}

export function archiveCategory(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): CategorySummary {
	const current = getCategory(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Category not found');
	db.prepare('UPDATE categories SET archived = 1, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getCategory(db, id)!;
}

export function restoreCategory(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): CategorySummary {
	const current = getCategory(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Category not found');
	db.prepare('UPDATE categories SET archived = 0, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getCategory(db, id)!;
}

export function deleteCategory(db: Database.Database, id: string): void {
	const current = getCategory(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Category not found');
	if (current.usageCount > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete a category that is used by transactions or schedules; archive it instead.'
		);
	}
	db.prepare('DELETE FROM categories WHERE id = ?').run(id);
}
