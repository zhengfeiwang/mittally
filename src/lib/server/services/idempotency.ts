import type { DbClient } from '../db/client.ts';

export interface IdempotentResult<T> {
	status: number;
	body: T;
	replayed: boolean;
}

/**
 * Executes a mutation at most once per idempotency key (Plan §5, acceptance check 16).
 * When key is omitted/blank, executes fn directly without storing.
 */
export async function runIdempotent<T>(
	db: DbClient,
	rawKey: string | null | undefined,
	status: number,
	fn: (tx: DbClient) => Promise<T>,
	now: Date = new Date()
): Promise<IdempotentResult<T>> {
	const key = rawKey?.trim();
	if (!key) {
		return { status, body: await fn(db), replayed: false };
	}

	const existing = await db.queryOne<{ response: string }>(
		'SELECT response FROM idempotency_keys WHERE key = ?',
		[key]
	);
	if (existing) {
		const parsed = JSON.parse(existing.response) as { status: number; body: T };
		return { status: parsed.status, body: parsed.body, replayed: true };
	}

	return db.transaction(async (tx) => {
		const recheck = await tx.queryOne<{ response: string }>(
			'SELECT response FROM idempotency_keys WHERE key = ?',
			[key]
		);
		if (recheck) {
			const parsed = JSON.parse(recheck.response) as { status: number; body: T };
			return { status: parsed.status, body: parsed.body, replayed: true };
		}

		const body = await fn(tx);
		await tx.execute('INSERT INTO idempotency_keys (key, response, created_at) VALUES (?, ?, ?)', [
			key,
			JSON.stringify({ status, body }),
			now.toISOString()
		]);
		return { status, body, replayed: false };
	});
}
