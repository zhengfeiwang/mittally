import { randomUUID } from 'node:crypto';
import type { PayeeSummary } from '../../types.ts';
import type { DbClient } from '../db/client.ts';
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

export async function listPayees(db: DbClient, includeArchived = true): Promise<PayeeSummary[]> {
	const where = includeArchived ? '' : 'WHERE p.archived = 0';
	const rows = await db.query<PayeeRow>(
		`${SELECT_PAYEES}
		 ${where}
		 ORDER BY p.archived ASC, p.name_normalized ASC`
	);
	return rows.map(toSummary);
}

export async function getPayee(db: DbClient, id: string): Promise<PayeeSummary | null> {
	const row = await db.queryOne<PayeeRow>(`${SELECT_PAYEES} WHERE p.id = ?`, [id]);
	return row ? toSummary(row) : null;
}

export async function findOrCreatePayee(
	db: DbClient,
	rawName: string,
	now: Date = new Date()
): Promise<{ payee: PayeeSummary; created: boolean }> {
	const validated = validateEntityName(rawName ?? '', 'Payee name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const existing = await db.queryOne<{ id: string; name: string; archived: number }>(
		'SELECT id, name, archived FROM payees WHERE name_normalized = ?',
		[validated.normalized]
	);

	if (existing) {
		if (existing.archived === 1) {
			throw new AppError(
				'VALIDATION',
				`Payee "${existing.name}" is archived. Restore it before using it on new entries.`,
				{ fieldErrors: { payee: `Payee "${existing.name}" is archived` } }
			);
		}
		return { payee: (await getPayee(db, existing.id))!, created: false };
	}

	const id = randomUUID();
	const ts = now.toISOString();
	await db.execute(
		`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
		 VALUES (?, ?, ?, NULL, 0, ?, ?)`,
		[id, validated.display, validated.normalized, ts, ts]
	);

	return { payee: (await getPayee(db, id))!, created: true };
}

export async function renamePayee(
	db: DbClient,
	id: string,
	rawName: string,
	now: Date = new Date()
): Promise<PayeeSummary> {
	const current = await getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');

	const validated = validateEntityName(rawName ?? '', 'Payee name');
	if (!validated.ok) {
		throw new AppError('VALIDATION', validated.error, { fieldErrors: { name: validated.error } });
	}

	const conflict = await db.queryOne<{ id: string }>(
		'SELECT id FROM payees WHERE name_normalized = ? AND id <> ?',
		[validated.normalized, id]
	);
	if (conflict) {
		throw new AppError('CONFLICT', 'Another payee already uses this name (use Merge instead)', {
			fieldErrors: { name: 'Another payee already uses this name' }
		});
	}

	await db.execute('UPDATE payees SET name = ?, name_normalized = ?, updated_at = ? WHERE id = ?', [
		validated.display,
		validated.normalized,
		now.toISOString(),
		id
	]);

	return (await getPayee(db, id))!;
}

/**
 * PAY-04: Merge payee sourceId into targetId atomically.
 * Reassigns all transactions and schedules from source to target, then deletes source.
 */
export async function mergePayee(
	db: DbClient,
	sourceId: string,
	targetId: string,
	now: Date = new Date()
): Promise<{ target: PayeeSummary; reassignedCount: number }> {
	if (sourceId === targetId) {
		throw new AppError('VALIDATION', 'Cannot merge a payee into itself', {
			fieldErrors: { targetId: 'Choose a different target payee' }
		});
	}

	const source = await getPayee(db, sourceId);
	if (!source) throw new AppError('NOT_FOUND', 'Source payee not found');
	const target = await getPayee(db, targetId);
	if (!target) throw new AppError('NOT_FOUND', 'Target payee not found');

	let reassignedCount = 0;
	const ts = now.toISOString();

	await db.transaction(async (tx) => {
		const txnRes = await tx.execute(
			'UPDATE transactions SET payee_id = ?, updated_at = ? WHERE payee_id = ?',
			[targetId, ts, sourceId]
		);
		const schRes = await tx.execute(
			'UPDATE schedules SET payee_id = ?, updated_at = ? WHERE payee_id = ?',
			[targetId, ts, sourceId]
		);
		reassignedCount = txnRes.rowCount + schRes.rowCount;

		if (!target.lastCategoryId && source.lastCategoryId) {
			await tx.execute('UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?', [
				source.lastCategoryId,
				ts,
				targetId
			]);
		}

		await tx.execute('DELETE FROM payees WHERE id = ?', [sourceId]);
	});

	return { target: (await getPayee(db, targetId))!, reassignedCount };
}

export async function archivePayee(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<PayeeSummary> {
	const current = await getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	await db.execute('UPDATE payees SET archived = 1, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	return (await getPayee(db, id))!;
}

export async function restorePayee(
	db: DbClient,
	id: string,
	now: Date = new Date()
): Promise<PayeeSummary> {
	const current = await getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	await db.execute('UPDATE payees SET archived = 0, updated_at = ? WHERE id = ?', [
		now.toISOString(),
		id
	]);
	return (await getPayee(db, id))!;
}

export async function deletePayee(db: DbClient, id: string): Promise<void> {
	const current = await getPayee(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Payee not found');
	if (current.usageCount > 0) {
		throw new AppError(
			'CONFLICT',
			'Cannot delete a payee that is used by transactions or schedules; archive or merge it instead.'
		);
	}
	await db.execute('DELETE FROM payees WHERE id = ?', [id]);
}
