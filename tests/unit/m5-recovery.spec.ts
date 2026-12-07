import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbClient } from '$lib/server/db/client';
import { openDatabase, openRawSqlite } from '$lib/server/db/connection';
import { applyMigrations } from '$lib/server/db/migrate';
import { createSqliteClient } from '$lib/server/db/sqlite';
import { createAccount, listAccounts } from '$lib/server/services/accounts';
import { getCalendarState, upsertCalendarYear } from '$lib/server/services/calendar';
import { createCategory } from '$lib/server/services/categories';
import { AppError } from '$lib/server/services/errors';
import { listPayees } from '$lib/server/services/payees';
import {
	clearThroughToday,
	listReconciliations,
	reconcileAccount
} from '$lib/server/services/reconciliations';
import { exportDataset, restoreDataset } from '$lib/server/services/recovery';
import { createSchedule, listSchedules } from '$lib/server/services/schedules';
import { archiveTag, listTags, renameTag } from '$lib/server/services/tags';
import {
	createTransaction,
	getTagDetail,
	listTransactions
} from '$lib/server/services/transactions';
import { createTransfer } from '$lib/server/services/transfers';
import {
	EXPECTED_B_BALANCES,
	EXPECTED_B_SUMMARIES,
	EXPECTED_BALANCES,
	EXPECTED_SUMMARIES
} from '../fixtures/prd-section-10';

const NOW = new Date('2026-09-30T04:00:00Z');

let dir: string;
let dbA: DbClient;
let dbB: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m5-'));
	dbA = openDatabase(path.join(dir, 'source.sqlite'));
	dbB = openDatabase(path.join(dir, 'target.sqlite'));
});

afterEach(async () => {
	await dbA.close();
	await dbB.close();
	rmSync(dir, { recursive: true, force: true });
});

async function populateFixtureA(db: DbClient) {
	const checking = await createAccount(
		db,
		{
			name: 'Checking',
			class: 'cash',
			type: 'debit_card',
			openingDate: '2026-08-01',
			openingBalance: '1000.00'
		},
		NOW
	);
	const savings = await createAccount(
		db,
		{
			name: 'Savings',
			class: 'cash',
			type: 'savings',
			openingDate: '2026-08-01',
			openingBalance: '200.00'
		},
		NOW
	);
	await createTransaction(
		db,
		{
			accountId: checking.id,
			date: '2026-08-05',
			direction: 'in',
			amount: '500.00',
			payee: 'Salary'
		},
		NOW
	);
	await createTransaction(
		db,
		{
			accountId: checking.id,
			date: '2026-08-10',
			direction: 'out',
			amount: '120.00',
			payee: 'Hotel',
			newTagNames: ['Trip2026']
		},
		NOW
	);
	await createTransaction(
		db,
		{
			accountId: checking.id,
			date: '2026-08-12',
			direction: 'out',
			amount: '30.00',
			payee: 'Meal',
			newTagNames: ['Trip2026', 'Reimbursable']
		},
		NOW
	);
	await createTransaction(
		db,
		{
			accountId: checking.id,
			date: '2026-08-14',
			direction: 'in',
			amount: '20.00',
			payee: 'Hotel refund',
			newTagNames: ['Trip2026']
		},
		NOW
	);
	await createTransaction(
		db,
		{
			accountId: checking.id,
			date: '2026-08-16',
			direction: 'out',
			amount: '40.00',
			payee: 'Office supplies',
			newTagNames: ['Reimbursable']
		},
		NOW
	);
	await createTransfer(
		db,
		{
			fromAccountId: checking.id,
			toAccountId: savings.id,
			date: '2026-08-18',
			amount: '200.00',
			newTagNames: ['Trip2026']
		},
		NOW
	);
	const trip = (await listTags(db)).find((t) => t.name === 'Trip2026')!;
	await renameTag(db, trip.id, 'Summer Trip', NOW);
	await archiveTag(db, trip.id, NOW);
	return { checking, savings, tripId: trip.id };
}

describe('PRD §10 Acceptance Check 14 (Fixture A export/restore & missing transfer side)', () => {
	it('round-trips Fixture A with renamed/archived tag preserving IDs, balances, and all summaries', async () => {
		const fx = await populateFixtureA(dbA);
		const exported = await exportDataset(dbA, NOW);

		const result = await restoreDataset(dbB, exported, { now: NOW });
		expect(result.counts.accounts).toBe(2);
		expect(result.counts.transactions).toBe(9);

		// Compare IDs, balances, and summaries verbatim
		const accB = await listAccounts(dbB);
		expect(accB.combinedBalance).toBe(EXPECTED_BALANCES.combined);
		expect(accB.accounts.map((a) => a.id).sort()).toEqual(
			(await listAccounts(dbA)).accounts.map((a) => a.id).sort()
		);
		expect((await listTransactions(dbB)).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);

		const restoredTrip = await getTagDetail(dbB, fx.tripId);
		expect(restoredTrip.tag.name).toBe('Summer Trip');
		expect(restoredTrip.tag.archived).toBe(true);
		expect(restoredTrip.summary).toEqual(EXPECTED_SUMMARIES.trip2026);
	});

	it('rejects a backup with a missing transfer side without altering existing data', async () => {
		await populateFixtureA(dbA);
		// Put a sentinel account in target DB to prove it stays untouched
		const sentinel = await createAccount(
			dbB,
			{ name: 'Existing Account', class: 'cash', type: 'wallet', openingBalance: '77.00' },
			NOW
		);

		const corrupted = await exportDataset(dbA, NOW);
		// Drop one side of the transfer pair
		const oneTransferIdx = corrupted.transactions.findIndex((t) => t.kind === 'transfer');
		const droppedTxnId = corrupted.transactions[oneTransferIdx].id;
		corrupted.transactions.splice(oneTransferIdx, 1);
		const droppedLineIds = new Set(
			corrupted.transactionLines.filter((l) => l.transaction_id === droppedTxnId).map((l) => l.id)
		);
		corrupted.transactionLines = corrupted.transactionLines.filter(
			(l) => l.transaction_id !== droppedTxnId
		);
		corrupted.lineTags = corrupted.lineTags.filter((lt) => !droppedLineIds.has(lt.line_id));

		await expect(restoreDataset(dbB, corrupted, { now: NOW })).rejects.toThrow(AppError);

		// Existing data in dbB is completely untouched
		const after = await listAccounts(dbB);
		expect(after.accounts).toHaveLength(1);
		expect(after.accounts[0].id).toBe(sentinel.id);
		expect(after.combinedBalance).toBe(7_700);
	});
});

describe('PRD §10 Acceptance Check 27 (v2 full round-trip, unbalanced split rejection, safety backup, migrations)', () => {
	it('round-trips splits, per-line tags, payees, reconciliations, schedules, and calendar; rejects unbalanced split', async () => {
		const debit = await createAccount(
			dbA,
			{
				name: 'Debit Card',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-01',
				openingBalance: '2000.00'
			},
			NOW
		);
		const credit = await createAccount(
			dbA,
			{ name: 'Credit Card', class: 'credit', type: 'credit_card', openingDate: '2026-09-01' },
			NOW
		);
		const groceries = await createCategory(dbA, 'Groceries', NOW);
		const household = await createCategory(dbA, 'Household', NOW);
		const dining = await createCategory(dbA, 'Dining', NOW);

		await createTransaction(
			dbA,
			{
				accountId: credit.id,
				date: '2026-09-03',
				direction: 'out',
				amount: '300.00',
				payee: 'Supermarket',
				lines: [
					{ direction: 'out', amount: '200.00', categoryId: groceries.id },
					{ direction: 'out', amount: '100.00', categoryId: household.id, newTagNames: ['Moving'] }
				]
			},
			NOW
		);
		await createTransaction(
			dbA,
			{
				accountId: debit.id,
				date: '2026-09-05',
				direction: 'out',
				amount: '500.00',
				payee: 'Movers',
				categoryId: household.id,
				newTagNames: ['Moving']
			},
			NOW
		);
		await createTransaction(
			dbA,
			{
				accountId: credit.id,
				date: '2026-09-08',
				direction: 'in',
				amount: '50.00',
				payee: 'Supermarket',
				categoryId: household.id,
				newTagNames: ['Moving']
			},
			NOW
		);
		await createTransfer(
			dbA,
			{ fromAccountId: debit.id, toAccountId: credit.id, date: '2026-09-20', amount: '250.00' },
			NOW
		);
		await createTransaction(
			dbA,
			{
				accountId: credit.id,
				date: '2026-09-21',
				direction: 'out',
				amount: '120.00',
				payee: 'Restaurant',
				lines: [
					{
						direction: 'out',
						amount: '80.00',
						categoryId: dining.id,
						newTagNames: ['Moving', 'Reimbursable']
					},
					{ direction: 'out', amount: '40.00', categoryId: dining.id, newTagNames: ['Moving'] }
				]
			},
			NOW
		);
		await clearThroughToday(dbA, debit.id, NOW);
		await reconcileAccount(
			dbA,
			debit.id,
			{ actualBalance: '1240.00', createAdjustment: true },
			NOW
		);

		await upsertCalendarYear(dbA, 2026, {
			source: 'owner',
			days: [
				{ date: '2026-10-01', dayType: 'holiday', name: 'National Day' },
				{ date: '2026-10-10', dayType: 'workday', name: 'Makeup' }
			]
		});
		await createSchedule(
			dbA,
			{
				kind: 'ordinary',
				accountId: debit.id,
				direction: 'out',
				amount: '3000.00',
				payee: 'Landlord',
				frequency: 'monthly',
				anchorDate: '2026-10-01',
				workingDayRule: 'next'
			},
			NOW
		);

		const exported = await exportDataset(dbA, NOW);

		// Put prior data in dbB to verify safety backup captures it before replacement
		await createAccount(
			dbB,
			{ name: 'Prior Wallet', class: 'cash', type: 'wallet', openingBalance: '99.00' },
			NOW
		);
		const res = await restoreDataset(dbB, exported, { now: NOW });
		expect(res.safetyBackupPath).not.toBeNull();
		expect(existsSync(res.safetyBackupPath!)).toBe(true);
		const safety = JSON.parse(readFileSync(res.safetyBackupPath!, 'utf8')) as {
			accounts: { name: string }[];
		};
		expect(safety.accounts.map((a) => a.name)).toEqual(['Prior Wallet']);

		// Verify restored Fixture B verbatim
		expect((await listAccounts(dbB)).combinedBalance).toBe(EXPECTED_B_BALANCES.combined);
		expect((await listTransactions(dbB)).summary).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);
		expect((await listPayees(dbB)).length).toBeGreaterThanOrEqual(4);
		expect(await listSchedules(dbB)).toHaveLength(1);
		expect(await listReconciliations(dbB, debit.id)).toHaveLength(1);
		expect((await getCalendarState(dbB)).days).toHaveLength(2);

		// Reject backup with unbalanced split lines without altering dbB
		const badSplit = structuredClone(exported);
		const splitLine = badSplit.transactionLines.find((l) => l.amount === -20_000)!;
		splitLine.amount = -19_000; // sum is now -290 != -300
		await expect(restoreDataset(dbB, badSplit, { now: NOW })).rejects.toThrow(/split lines sum/i);
		expect((await listAccounts(dbB)).combinedBalance).toBe(EXPECTED_B_BALANCES.combined);
	});

	it('STO-06: applies a subsequent migration cleanly on top of an existing v1 database', async () => {
		const raw = openRawSqlite(path.join(dir, 'upgrade.sqlite'));
		const upgradeDb = createSqliteClient(raw);
		try {
			await populateFixtureA(upgradeDb);
			const migDir = path.join(dir, 'migrations-test');
			mkdirSync(migDir, { recursive: true });
			// Copy existing migrations and add a synthetic 0099 migration
			writeFileSync(
				path.join(migDir, '0001_init.sql'),
				readFileSync(path.resolve('migrations/0001_init.sql'), 'utf8')
			);
			writeFileSync(
				path.join(migDir, '0002_account_unique_by_class_type.sql'),
				readFileSync(path.resolve('migrations/0002_account_unique_by_class_type.sql'), 'utf8')
			);
			writeFileSync(
				path.join(migDir, '0003_account_notes.sql'),
				readFileSync(path.resolve('migrations/0003_account_notes.sql'), 'utf8')
			);
			writeFileSync(
				path.join(migDir, '0099_add_test_setting.sql'),
				`INSERT OR IGNORE INTO settings (key, value) VALUES ('upgrade_verified', 'yes');\n`
			);

			applyMigrations(raw, migDir);
			const versions = await upgradeDb.query<{ version: number }>(
				'SELECT version FROM schema_migrations ORDER BY version ASC'
			);
			expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 99]);
			expect((await listAccounts(upgradeDb)).combinedBalance).toBe(EXPECTED_BALANCES.combined);
		} finally {
			await upgradeDb.close();
		}
	});
});
