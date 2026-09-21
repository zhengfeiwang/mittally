import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { openDatabase } from '../src/lib/server/db/connection.ts';
import { isFutureDate, isValidDate } from '../src/lib/server/domain/dates.ts';
import { formatFen } from '../src/lib/server/domain/money.ts';
import {
	EXPECTED_BALANCES,
	FIXTURE_ACCOUNTS,
	FIXTURE_ENTRIES
} from '../tests/fixtures/prd-section-10.ts';

const dbPath = process.env.DATABASE_PATH ?? 'data/dev.sqlite';

if (process.argv.includes('--reset')) {
	for (const suffix of ['', '-wal', '-shm']) {
		rmSync(dbPath + suffix, { force: true });
	}
	console.log(`reset: deleted ${dbPath}{,-wal,-shm}`);
}

for (const entry of FIXTURE_ENTRIES) {
	if (!isValidDate(entry.date)) {
		throw new Error(`fixture entry has an invalid date: ${entry.payee} ${entry.date}`);
	}
	if (isFutureDate(entry.date)) {
		throw new Error(`fixture entry is dated in the future: ${entry.payee} ${entry.date}`);
	}
}

const db = openDatabase(dbPath);

const normalize = (name: string): string => name.trim().normalize('NFC').toLowerCase();

const seed = db.transaction(() => {
	db.exec(`
		DELETE FROM transaction_tags;
		DELETE FROM transactions;
		DELETE FROM tags;
		DELETE FROM categories;
		DELETE FROM accounts;
		DELETE FROM idempotency_keys;
	`);
	const now = new Date().toISOString();

	const accountIds = new Map<string, string>();
	for (const account of FIXTURE_ACCOUNTS) {
		const id = randomUUID();
		db.prepare(
			`INSERT INTO accounts (id, name, name_normalized, type, archived, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 0, ?, ?)`
		).run(id, account.name, normalize(account.name), account.type, now, now);
		accountIds.set(account.name, id);
	}

	const tagIds = new Map<string, string>();
	const tagId = (name: string): string => {
		let id = tagIds.get(name);
		if (!id) {
			id = randomUUID();
			db.prepare(
				`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, 0, ?, ?)`
			).run(id, name, normalize(name), now, now);
			tagIds.set(name, id);
		}
		return id;
	};

	for (const entry of FIXTURE_ENTRIES) {
		const id = randomUUID();
		db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, category_id, payee, notes, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, 1, ?, ?)`
		).run(
			id,
			accountIds.get(entry.account)!,
			entry.date,
			entry.amount,
			entry.kind,
			entry.payee,
			entry.transferId ?? null,
			now,
			now
		);
		for (const tag of entry.tags) {
			db.prepare('INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)').run(
				id,
				tagId(tag)
			);
		}
	}
});
seed();

const balances = new Map(
	(
		db
			.prepare(
				`SELECT a.name AS name, COALESCE(SUM(t.amount), 0) AS balance
				 FROM accounts a
				 LEFT JOIN transactions t ON t.account_id = a.id
				 GROUP BY a.id`
			)
			.all() as { name: string; balance: number }[]
	).map((row) => [row.name, row.balance])
);
const combined = [...balances.values()].reduce((sum, balance) => sum + balance, 0);

const expected = new Map([
	['Checking', EXPECTED_BALANCES.checking],
	['Savings', EXPECTED_BALANCES.savings]
]);

console.log('PRD §10 fixture seeded:');
let failed = false;
for (const [name, want] of expected) {
	const got = balances.get(name);
	const ok = got === want;
	failed ||= !ok;
	console.log(
		`  ${name}: ${formatFen(got ?? 0)} (expected ${formatFen(want)}) ${ok ? 'OK' : 'MISMATCH'}`
	);
}
if (combined !== EXPECTED_BALANCES.combined) failed = true;
console.log(
	`  Combined: ${formatFen(combined)} (expected ${formatFen(EXPECTED_BALANCES.combined)}) ${combined === EXPECTED_BALANCES.combined ? 'OK' : 'MISMATCH'}`
);

db.close();
if (failed) {
	console.error('seed verification failed');
	process.exit(1);
}
