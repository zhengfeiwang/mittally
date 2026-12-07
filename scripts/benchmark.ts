import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { openRawSqlite } from '../src/lib/server/db/connection.ts';
import { createSqliteClient } from '../src/lib/server/db/sqlite.ts';
import {
	getCategoryReport,
	getMonthlyReport,
	getOverviewReport,
	getTagReport
} from '../src/lib/server/services/reports.ts';
import { listTransactions } from '../src/lib/server/services/transactions.ts';

const ACCOUNT_COUNT = 20;
const TAG_COUNT = 200;
const CATEGORY_COUNT = 20;
const PAYEE_COUNT = 100;
const TXN_COUNT = 50_000;
const ITERATIONS = 15;
const P95_TARGET_MS = 300;

function percentile(values: number[], p: number): number {
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
	return sorted[idx];
}

async function measure(
	label: string,
	fn: () => Promise<unknown>
): Promise<{ label: string; p50: number; p95: number }> {
	// Warmup
	await fn();
	const times: number[] = [];
	for (let i = 0; i < ITERATIONS; i++) {
		const start = performance.now();
		await fn();
		times.push(performance.now() - start);
	}
	return {
		label,
		p50: percentile(times, 50),
		p95: percentile(times, 95)
	};
}

async function main(): Promise<void> {
	const dir = mkdtempSync(path.join(tmpdir(), 'mittally-bench-'));
	const dbPath = path.join(dir, 'bench.sqlite');
	const raw = openRawSqlite(dbPath);
	const db = createSqliteClient(raw);

	try {
		const seedStart = performance.now();
		const ts = '2026-10-01T00:00:00.000Z';

		const accountIds: string[] = [];
		const tagIds: string[] = [];
		const categoryIds: string[] = [];
		const payeeIds: string[] = [];

		raw.transaction(() => {
			const insertAcc = raw.prepare(
				`INSERT INTO accounts (id, name, name_normalized, class, type, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
			);
			const insertTxn = raw.prepare(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, NULL, 'cleared', NULL, 1, ?, ?)`
			);
			const insertLine = raw.prepare(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, ?, NULL)`
			);
			const insertTag = raw.prepare(
				`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, 0, ?, ?)`
			);
			const insertCat = raw.prepare(
				`INSERT INTO categories (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, 0, ?, ?)`
			);
			const insertPayee = raw.prepare(
				`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
				 VALUES (?, ?, ?, NULL, 0, ?, ?)`
			);
			const insertLineTag = raw.prepare(`INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?)`);

			for (let i = 0; i < ACCOUNT_COUNT; i++) {
				const id = randomUUID();
				accountIds.push(id);
				const cls = i < 15 ? 'cash' : 'credit';
				const type = cls === 'cash' ? 'debit_card' : 'credit_card';
				insertAcc.run(id, `Account ${i + 1}`, `account ${i + 1}`, cls, type, ts, ts);
				const opId = randomUUID();
				insertTxn.run(opId, id, '2024-01-01', 100_000, 'opening_balance', null, ts, ts);
				insertLine.run(randomUUID(), opId, 100_000, null);
			}

			for (let i = 0; i < TAG_COUNT; i++) {
				const id = randomUUID();
				tagIds.push(id);
				insertTag.run(id, `Tag${i + 1}`, `tag${i + 1}`, ts, ts);
			}

			for (let i = 0; i < CATEGORY_COUNT; i++) {
				const id = randomUUID();
				categoryIds.push(id);
				insertCat.run(id, `Category ${i + 1}`, `category ${i + 1}`, ts, ts);
			}

			for (let i = 0; i < PAYEE_COUNT; i++) {
				const id = randomUUID();
				payeeIds.push(id);
				insertPayee.run(id, `Payee ${i + 1}`, `payee ${i + 1}`, ts, ts);
			}

			const baseMs = Date.UTC(2024, 0, 1);
			const spanDays = 1000;
			for (let i = 0; i < TXN_COUNT; i++) {
				const txnId = randomUUID();
				const lineId = randomUUID();
				const accId = accountIds[i % ACCOUNT_COUNT];
				const payeeId = payeeIds[i % PAYEE_COUNT];
				const catId = categoryIds[i % CATEGORY_COUNT];
				const d = new Date(baseMs + (i % spanDays) * 86_400_000).toISOString().slice(0, 10);
				const amount = i % 10 === 0 ? 50_000 : -((i % 200) * 100 + 50);

				insertTxn.run(txnId, accId, d, amount, 'ordinary', payeeId, ts, ts);
				insertLine.run(lineId, txnId, amount, catId);

				if (i % 2 === 0) {
					insertLineTag.run(lineId, tagIds[i % TAG_COUNT]);
				}
				if (i % 5 === 0) {
					const secondTag = tagIds[(i + 7) % TAG_COUNT];
					if (secondTag !== tagIds[i % TAG_COUNT]) {
						insertLineTag.run(lineId, secondTag);
					}
				}
			}
		})();

		// Refresh query planner stats
		raw.exec('ANALYZE;');

		const seedMs = (performance.now() - seedStart).toFixed(0);
		console.log(
			`Seeded ${TXN_COUNT.toLocaleString()} transactions, ${ACCOUNT_COUNT} accounts, ${TAG_COUNT} tags in ${seedMs} ms`
		);

		const results = [
			await measure('listTransactions (all, page 50 + full summary)', () =>
				listTransactions(db, { limit: 50 })
			),
			await measure('listTransactions (1yr + 2 tags ALL, page 50)', () =>
				listTransactions(db, {
					dateFrom: '2026-01-01',
					dateTo: '2026-12-31',
					tagIds: [tagIds[0], tagIds[7]],
					tagMode: 'all',
					limit: 50
				})
			),
			await measure('getOverviewReport (1yr)', () =>
				getOverviewReport(db, { dateFrom: '2026-01-01', dateTo: '2026-12-31' })
			),
			await measure('getMonthlyReport (3yr)', () =>
				getMonthlyReport(db, { dateFrom: '2024-01-01', dateTo: '2026-12-31' })
			),
			await measure('getCategoryReport (1yr)', () =>
				getCategoryReport(db, { dateFrom: '2026-01-01', dateTo: '2026-12-31' })
			),
			await measure('getTagReport (1yr, all 200 tags)', () =>
				getTagReport(db, { dateFrom: '2026-01-01', dateTo: '2026-12-31' })
			)
		];

		let failed = false;
		for (const r of results) {
			const status = r.p95 < P95_TARGET_MS ? 'PASS' : 'FAIL';
			if (status === 'FAIL') failed = true;
			console.log(
				`  [${status}] ${r.label.padEnd(48)} p50=${r.p50.toFixed(1)}ms  p95=${r.p95.toFixed(1)}ms`
			);
		}

		if (failed) {
			console.error(`One or more queries exceeded the ${P95_TARGET_MS} ms p95 target.`);
			process.exitCode = 1;
		} else {
			console.log(`All queries passed p95 < ${P95_TARGET_MS} ms target.`);
		}
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
