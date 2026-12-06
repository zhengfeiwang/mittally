import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { PayeeSummary } from '../../types.ts';
import { validateEntityName } from '../domain/names.ts';
import { AppError } from './errors.ts';

interface PayeeRow {
	id: string;
	name: string;
	archived: number;
	last_category_id: string | null;
	last_category_name: string | null;
	usage_count: number;
}

const SELECT_PAYEES = `
	SELECT
		p.id,
		p.name,
		p.archived,
		p.last_category_id,
		c.name AS last_category_name,
		(
			(SELECT COUNT(*) FROM transactions t WHERE t.payee_id = p.id) +
			(SELECT COUNT(*) FROM schedules s WHERE s.payee_id = p.id)
		) AS usage_count
	FROM payees p
	LEFT JOIN categories c ON c.id = p.last_category_id
`;

function toSummary(row: PayeeRow): PayeeSummary {
	return {
		id: row.id,
		name: row.name,
		archived: row.archived === 1,
		lastCategoryId: row.last_category_id,
		lastCategoryName: row.last_category_name,
		usageCount: row.usage_count
	};
}

export function listPayees(db: Database.Database, includeArchived = true): PayeeSummary[] {
	const where = includeArchived ? '' : 'WHERE p.archived = 0';
	const rows = db
		.prepare(
			`${SELECT_PAYEES}
			 ${where}
			 ORDER BY p.archived ASC, p.name_normalized ASC`
		)
		.all() as PayeeRow[];
	return rows.map(toSummary);
}

export function getPayee(db: Database.Database, id: string): PayeeSummary | null {
	const row = db.prepare(`${SELECT_PAYEES} WHERE p.id = ?`).get(id) as PayeeRow | undefined;
	return row ? toSummary(row) : null;
}

export function findOrCreatePayee(
	db: Database.Database,
	rawName: string,
	now: Date = new Date()
): { payee: PayeeSummary; created: boolean } {
	const validated = validateEntityName(rawName ?? '', 'Payee name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const existing = db
		.prepare('SELECT id, name, archived FROM payees WHERE name_normalized = ?')
		.get(validated.normalized) as { id: string; name: string; archived: number } | undefined;

	if (existing) {
		if (existing.archived === 1) {
			throw new AppError(
				'VALIDATION',
				`Payee "${existing.name}" is archived. Restore it before using it on new entries.`,
				{ fieldErrors: { payee: `Payee "${existing.name}" is archived` } }
			);
		}
		return { payee: getPayee(db, existing.id)!, created: false };
	}

	const id = randomUUID();
	const ts = now.toISOString();
	db.prepare(
		`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
		 VALUES (?, ?, ?, NULL, 0, ?, ?)`
	).run(id, validated.display, validated.normalized, ts, ts);

	return { payee: getPayee(db, id)!, created: true };
}

export function renamePayee(
	db: Database.Database,
	id: string,
	rawName: string,
	now: Date = new Date()
): PayeeSummary {
	const current = getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');

	const validated = validateEntityName(rawName ?? '', 'Payee name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const conflict = db
		.prepare('SELECT id FROM payees WHERE name_normalized = ? AND id <> ?')
		.get(validated.normalized, id);
	if (conflict) {
		throw new AppError('CONFLICT', 'Another payee already uses this name (use Merge instead)', {
			fieldErrors: { name: 'Another payee already uses this name' }
		});
	}

	db.prepare('UPDATE payees SET name = ?, name_normalized = ?, updated_at = ? WHERE id = ?').run(
		validated.display,
		validated.normalized,
		now.toISOString(),
		id
	);

	return getPayee(db, id)!;
}

/**
 * PAY-04: Merge payee sourceId into targetId atomically.
 * Reassigns all transactions and schedules from source to target, then deletes source.
 */
export function mergePayee(
	db: Database.Database,
	sourceId: string,
	targetId: string,
	now: Date = new Date()
): { target: PayeeSummary; reassignedCount: number } {
	if (sourceId === targetId) {
		throw new AppError('VALIDATION', 'Cannot merge a payee into itself', {
			fieldErrors: { targetId: 'Choose a different target payee' }
		});
	}

	const source = getPayee(db, sourceId);
	if (!source) throw new AppError('NOT_FOUND', 'Source payee not found');
	const target = getPayee(db, targetId);
	if (!target) throw new AppError('NOT_FOUND', 'Target payee not found');

	let reassignedCount = 0;
	const ts = now.toISOString();

	db.transaction(() => {
		const txnRes = db
			.prepare('UPDATE transactions SET payee_id = ?, updated_at = ? WHERE payee_id = ?')
			.run(targetId, ts, sourceId);
		const schRes = db
			.prepare('UPDATE schedules SET payee_id = ?, updated_at = ? WHERE payee_id = ?')
			.run(targetId, ts, sourceId);
		reassignedCount = txnRes.changes + schRes.changes;

		if (!target.lastCategoryId && source.lastCategoryId) {
			db.prepare('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?').run(
				source.lastCategoryId,
				ts,
				targetId
			);
		}

		db.prepare('DELETE FROM payees WHERE id = ?').run(sourceId);
	})();

	return { target: getPayee(db, targetId)!, reassignedCount };
}

export function archivePayee(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): PayeeSummary {
	const current = getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	db.prepare('UPDATE payees SET archived = 1, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getPayee(db, id)!;
}

export function restorePayee(
	db: Database.Database,
	id: string,
	now: Date = new Date()
): PayeeSummary {
	const current = getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	db.prepare('UPDATE payees SET archived = 0, updated_at = ? WHERE id = ?').run(
		now.toISOString(),
		id
	);
	return getPayee(db, id)!;
}

export function deletePayee(db: Database.Database, id: string): void {
	const current = getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	if (current.usageCount > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete a payee that is used by transactions or schedules; archive or merge it instead.'
		);
	}
	db.prepare('DELETE FROM payees WHERE id = ?').run(id);
}
