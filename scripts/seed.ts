import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { openDatabase } from '../src/lib/server/db/connection.ts';
import { isFutureDate, isValidDate } from '../src/lib/server/domain/dates.ts';
import { formatFen } from '../src/lib/server/domain/money.ts';
import {
	EXPECTED_B_BALANCES,
	EXPECTED_B_RECONCILIATION,
	EXPECTED_BALANCES,
	FIXTURE_ACCOUNTS,
	FIXTURE_B_ACCOUNTS,
	FIXTURE_B_ENTRIES,
	FIXTURE_ENTRIES
} from '../tests/fixtures/prd-section-10.ts';

const dbPath = process.env.DATABASE_PATH ?? 'data/dev.sqlite';

if (/(personal|prod)/i.test(dbPath) && !process.argv.includes('--force')) {
	console.error(
		`Refusing to seed "${dbPath}" (looks like a personal/production database). Pass --force to override.`
	);
	process.exit(1);
}

if (process.argv.includes('--reset')) {
	for (const suffix of ['', '-wal', '-shm']) {
		rmSync(dbPath + suffix, { force: true });
	}
	console.log(`reset: deleted ${dbPath}{,-wal,-shm}`);
}

const allAccounts = [...FIXTURE_ACCOUNTS, ...FIXTURE_B_ACCOUNTS];
const allEntries = [...FIXTURE_ENTRIES, ...FIXTURE_B_ENTRIES];

for (const entry of allEntries) {
	if (!isValidDate(entry.date)) {
		throw new Error(`fixture entry has an invalid date: ${entry.ref} ${entry.date}`);
	}
	if (isFutureDate(entry.date)) {
		throw new Error(`fixture entry is dated in the future: ${entry.ref} ${entry.date}`);
	}
	const lineSum = entry.lines.reduce((sum, line) => sum + line.amount, 0);
	if (lineSum !== entry.amount) {
		throw new Error(`fixture entry ${entry.ref} lines sum to ${lineSum}, expected ${entry.amount}`);
	}
}

const db = openDatabase(dbPath);

const normalize = (name: string): string => name.trim().normalize('NFC').toLowerCase();

const seed = db.transaction(() => {
	db.exec(`
		DELETE FROM reconciliations;
		DELETE FROM line_tags;
		DELETE FROM transaction_lines;
		DELETE FROM transactions;
		DELETE FROM schedule_line_tags;
		DELETE FROM schedule_lines;
		DELETE FROM schedules;
		DELETE FROM calendar_days;
		DELETE FROM calendar_years;
		DELETE FROM tags;
		DELETE FROM categories;
		DELETE FROM payees;
		DELETE FROM accounts;
		DELETE FROM idempotency_keys;
	`);
	const now = new Date().toISOString();

	const accountIds = new Map<string, string>();
	for (const account of allAccounts) {
		const id = randomUUID();
		db.prepare(
			`INSERT INTO accounts (id, name, name_normalized, class, type, archived, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
		).run(id, account.name, normalize(account.name), account.class, account.type, now, now);
		accountIds.set(account.name, id);
	}

	const categoryIds = new Map<string, string>();
	const categoryId = (name: string): string => {
		const key = normalize(name);
		let id = categoryIds.get(key);
		if (!id) {
			id = randomUUID();
			db.prepare(
				`INSERT INTO categories (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, 0, ?, ?)`
			).run(id, name, key, now, now);
			categoryIds.set(key, id);
		}
		return id;
	};

	const tagIds = new Map<string, string>();
	const tagId = (name: string): string => {
		const key = normalize(name);
		let id = tagIds.get(key);
		if (!id) {
			id = randomUUID();
			db.prepare(
				`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, 0, ?, ?)`
			).run(id, name, key, now, now);
			tagIds.set(key, id);
		}
		return id;
	};

	const payeeIds = new Map<string, string>();
	const payeeId = (name: string, lastCategoryId: string | null): string => {
		const key = normalize(name);
		let id = payeeIds.get(key);
		if (!id) {
			id = randomUUID();
			db.prepare(
				`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 0, ?, ?)`
			).run(id, name, key, lastCategoryId, now, now);
			payeeIds.set(key, id);
		} else if (lastCategoryId !== null) {
			db.prepare(`UPDATE payees SET last_category_id = ?, updated_at = ? WHERE id = ?`).run(
				lastCategoryId,
				now,
				id
			);
		}
		return id;
	};

	const entryIds = new Map<string, string>();
	for (const entry of allEntries) {
		const txnId = randomUUID();
		entryIds.set(entry.ref, txnId);

		const singleLineCategoryId =
			entry.kind === 'ordinary' && entry.lines.length === 1 && entry.lines[0].category
				? categoryId(entry.lines[0].category)
				: null;
		const resolvedPayeeId =
			entry.kind === 'ordinary' ? payeeId(entry.payee, singleLineCategoryId) : null;

		db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?, ?)`
		).run(
			txnId,
			accountIds.get(entry.account)!,
			entry.date,
			entry.amount,
			entry.kind,
			resolvedPayeeId,
			entry.cleared ?? 'uncleared',
			entry.transferId ?? null,
			now,
			now
		);

		entry.lines.forEach((line, position) => {
			const lineId = randomUUID();
			const catId = line.category ? categoryId(line.category) : null;
			db.prepare(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, ?, ?, ?, NULL)`
			).run(lineId, txnId, position, line.amount, catId);
			for (const tag of line.tags) {
				db.prepare('INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?)').run(lineId, tagId(tag));
			}
		});
	}

	// Record Fixture B's reconciliation history entry (B6).
	db.prepare(
		`INSERT INTO reconciliations (id, account_id, date, confirmed_balance, adjustment_transaction_id, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`
	).run(
		randomUUID(),
		accountIds.get(EXPECTED_B_RECONCILIATION.account)!,
		EXPECTED_B_RECONCILIATION.date,
		EXPECTED_B_RECONCILIATION.confirmedBalance,
		entryIds.get('B6')!,
		now
	);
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

const expected = new Map([
	['Checking', EXPECTED_BALANCES.checking],
	['Savings', EXPECTED_BALANCES.savings],
	['Debit Card', EXPECTED_B_BALANCES.debitCard],
	['Credit Card', EXPECTED_B_BALANCES.creditCard]
]);

console.log('PRD §10 fixtures A + B seeded:');
let failed = false;
for (const [name, want] of expected) {
	const got = balances.get(name);
	const ok = got === want;
	failed ||= !ok;
	console.log(
		`  ${name}: ${formatFen(got ?? 0)} (expected ${formatFen(want)}) ${ok ? 'OK' : 'MISMATCH'}`
	);
}
const combinedA = (balances.get('Checking') ?? 0) + (balances.get('Savings') ?? 0);
const combinedB = (balances.get('Debit Card') ?? 0) + (balances.get('Credit Card') ?? 0);
if (combinedA !== EXPECTED_BALANCES.combined) failed = true;
if (combinedB !== EXPECTED_B_BALANCES.combined) failed = true;
console.log(
	`  Fixture A combined: ${formatFen(combinedA)} (expected ${formatFen(EXPECTED_BALANCES.combined)}) ${combinedA === EXPECTED_BALANCES.combined ? 'OK' : 'MISMATCH'}`
);
console.log(
	`  Fixture B combined: ${formatFen(combinedB)} (expected ${formatFen(EXPECTED_B_BALANCES.combined)}) ${combinedB === EXPECTED_B_BALANCES.combined ? 'OK' : 'MISMATCH'}`
);

db.close();
if (failed) {
	console.error('seed verification failed');
	process.exit(1);
}
