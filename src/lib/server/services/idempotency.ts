import type Database from 'better-sqlite3';

export interface IdempotentResult<T> {
	status: number;
	body: T;
	replayed: boolean;
}

/**
 * Executes a mutation at most once per idempotency key (Plan §5, acceptance check 16).
 * When key is omitted/blank, executes fn directly without storing.
 */
export function runIdempotent<T>(
	db: Database.Database,
	rawKey: string | null | undefined,
	status: number,
	fn: () => T,
	now: Date = new Date()
): IdempotentResult<T> {
	const key = rawKey?.trim();
	if (!key) {
		return { status, body: fn(), replayed: false };
	}

	const existing = db.prepare('SELECT response FROM idempotency_keys WHERE key = ?').get(key) as
		{ response: string } | undefined;
	if (existing) {
		const parsed = JSON.parse(existing.response) as { status: number; body: T };
		return { status: parsed.status, body: parsed.body, replayed: true };
	}

	return db.transaction(() => {
		const recheck = db.prepare('SELECT response FROM idempotency_keys WHERE key = ?').get(key) as
			{ response: string } | undefined;
		if (recheck) {
			const parsed = JSON.parse(recheck.response) as { status: number; body: T };
			return { status: parsed.status, body: parsed.body, replayed: true };
		}

		const body = fn();
		db.prepare('INSERT INTO idempotency_keys (key, response, created_at) VALUES (?, ?, ?)').run(
			key,
			JSON.stringify({ status, body }),
			now.toISOString()
		);
		return { status, body, replayed: false };
	})();
}
