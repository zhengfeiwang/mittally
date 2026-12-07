import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DbClient } from '$lib/server/db/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import { createAccount, listAccounts } from '$lib/server/services/accounts';
import { createCategory } from '$lib/server/services/categories';
import { AppError } from '$lib/server/services/errors';
import {
	adjustAccountBalance,
	clearThroughToday,
	getReconcilePreview,
	listReconciliations,
	reconcileAccount
} from '$lib/server/services/reconciliations';
import {
	getCategoryReport,
	getMonthlyReport,
	getOverviewReport,
	getTagReport
} from '$lib/server/services/reports';
import { listTags } from '$lib/server/services/tags';
import {
	createTransaction,
	deleteTransaction,
	getTransaction,
	listTransactions,
	setTransactionCleared,
	updateTransaction
} from '$lib/server/services/transactions';
import { createTransfer } from '$lib/server/services/transfers';
import {
	EXPECTED_B_BALANCES,
	EXPECTED_B_RECONCILIATION,
	EXPECTED_B_SUMMARIES
} from '../fixtures/prd-section-10';

const NOW = new Date('2026-09-30T04:00:00Z'); // 2026-09-30 12:00 Asia/Shanghai

let dir: string;
let db: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m3-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
});

afterEach(async () => {
	await db.close();
	rmSync(dir, { recursive: true, force: true });
});

async function buildFixtureB() {
	const debit = await createAccount(
		db,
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
		db,
		{
			name: 'Credit Card',
			class: 'credit',
			type: 'credit_card',
			openingDate: '2026-09-01',
			openingBalance: '0'
		},
		NOW
	);

	const groceries = await createCategory(db, 'Groceries', NOW);
	const household = await createCategory(db, 'Household', NOW);
	const dining = await createCategory(db, 'Dining', NOW);

	const b1 = await createTransaction(
		db,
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
	const b2 = await createTransaction(
		db,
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
	const b3 = await createTransaction(
		db,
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
	const b4 = await createTransfer(
		db,
		{
			fromAccountId: debit.id,
			toAccountId: credit.id,
			date: '2026-09-20',
			amount: '250.00'
		},
		NOW
	);
	const b5 = await createTransaction(
		db,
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

	const tags = await listTags(db);
	const movingTag = tags.find((t) => t.name === 'Moving')!;
	const reimbTag = tags.find((t) => t.name === 'Reimbursable')!;

	return { debit, credit, groceries, household, dining, b1, b2, b3, b4, b5, movingTag, reimbTag };
}

describe('PRD §10 Acceptance Check 23 (Reconciliation & Fixture B complete)', () => {
	it('reconciles Debit Card with -10.00 adjustment, keeps activity totals unchanged, and guards reconciled edits', async () => {
		const fx = await buildFixtureB();

		// Mark all Debit Card entries through today as cleared (B2 + B4a; B0 opening is already reconciled)
		const cleared = await clearThroughToday(db, fx.debit.id, NOW);
		expect(cleared.clearedCount).toBe(2);
		expect(cleared.preview.clearedBalance).toBe(EXPECTED_B_RECONCILIATION.clearedBalanceBefore);

		// Mismatch without createAdjustment=true is rejected
		await expect(
			reconcileAccount(db, fx.debit.id, { actualBalance: '1240.00', createAdjustment: false }, NOW)
		).rejects.toThrow(AppError);

		// Reconcile with createAdjustment=true produces B6 (-10.00)
		const rec = await reconcileAccount(
			db,
			fx.debit.id,
			{ actualBalance: '1240.00', createAdjustment: true, date: '2026-09-30' },
			NOW
		);
		expect(rec.reconciledCount).toBe(2);
		expect(rec.adjustment).not.toBeNull();
		expect(rec.adjustment!.kind).toBe('adjustment');
		expect(rec.adjustment!.amount).toBe(EXPECTED_B_RECONCILIATION.adjustment);
		expect(rec.adjustment!.cleared).toBe('reconciled');
		expect(rec.account.balance).toBe(EXPECTED_B_BALANCES.debitCard);
		expect(rec.account.clearedBalance).toBe(EXPECTED_B_BALANCES.debitCard);

		// Combined balance matches Fixture B verbatim (1,240 - 120 = 1,120)
		expect((await listAccounts(db)).combinedBalance).toBe(EXPECTED_B_BALANCES.combined);

		// All Debit entries are now reconciled
		expect((await getTransaction(db, fx.b2.id))!.cleared).toBe('reconciled');
		expect((await getReconcilePreview(db, fx.debit.id)).unclearedCount).toBe(0);
		expect(await listReconciliations(db, fx.debit.id)).toHaveLength(1);

		// Activity totals are completely unchanged by the adjustment
		expect((await listTransactions(db)).summary).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);

		// Overview report lists the -10.00 adjustment separately
		const overview = await getOverviewReport(
			db,
			{ dateFrom: '2026-09-01', dateTo: '2026-09-30' },
			NOW
		);
		expect(overview.activity).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);
		expect(overview.adjustmentsTotal).toBe(EXPECTED_B_BALANCES.adjustments);
		expect(overview.adjustmentsCount).toBe(1);

		// REC-06: Editing B2's amount without confirmReconciled throws 409 RECONCILED_CONFIRMATION_REQUIRED
		try {
			await updateTransaction(
				db,
				fx.b2.id,
				{
					accountId: fx.debit.id,
					date: '2026-09-05',
					direction: 'out',
					amount: '510.00',
					payee: 'Movers',
					categoryId: fx.household.id,
					tagIds: [fx.movingTag.id]
				},
				fx.b2.version,
				NOW
			);
			expect.unreachable('should require reconciled confirmation');
		} catch (err) {
			expect(err).toBeInstanceOf(AppError);
			expect((err as AppError).code).toBe('RECONCILED_CONFIRMATION_REQUIRED');
			expect((err as AppError).status).toBe(409);
		}

		// Retrying with confirmReconciled: true succeeds
		const edited = await updateTransaction(
			db,
			fx.b2.id,
			{
				accountId: fx.debit.id,
				date: '2026-09-05',
				direction: 'out',
				amount: '510.00',
				payee: 'Movers',
				categoryId: fx.household.id,
				tagIds: [fx.movingTag.id],
				confirmReconciled: true
			},
			fx.b2.version,
			NOW
		);
		expect(edited.amount).toBe(-51_000);

		// Deleting a reconciled entry also requires confirmReconciled
		await expect(deleteTransaction(db, fx.b2.id)).rejects.toThrow(AppError);
		await expect(
			deleteTransaction(db, fx.b2.id, { confirmReconciled: true })
		).resolves.toBeUndefined();
	});

	it('answering Yes to a matching balance creates no adjustment and reconciles cleared entries', async () => {
		const fx = await buildFixtureB();
		await setTransactionCleared(db, fx.b1.id, 'cleared', NOW);
		const preview = await getReconcilePreview(db, fx.credit.id);
		expect(preview.clearedBalance).toBe(-30_000);

		const rec = await reconcileAccount(
			db,
			fx.credit.id,
			{ actualBalance: '-300.00', createAdjustment: false },
			NOW
		);
		expect(rec.adjustment).toBeNull();
		expect(rec.reconciledCount).toBe(1);
		expect((await getTransaction(db, fx.b1.id))!.cleared).toBe('reconciled');
	});
});

describe('PRD §10 Acceptance Check 13 (Pagination vs full totals & Reports)', () => {
	it('paginates deterministically while summary always equals the full matching dataset', async () => {
		const acc = await createAccount(
			db,
			{
				name: 'Main',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-01',
				openingBalance: '1000.00'
			},
			NOW
		);

		// Create 12 ordinary entries of -10.00 each (total -120.00, 13 entries incl. opening)
		for (let i = 1; i <= 12; i++) {
			const day = String(i).padStart(2, '0');
			await createTransaction(
				db,
				{
					accountId: acc.id,
					date: `2026-09-${day}`,
					direction: 'out',
					amount: '10.00',
					payee: `Shop ${i}`
				},
				NOW
			);
		}

		const fullSummary = {
			count: 12,
			transactionCount: 12,
			moneyIn: 0,
			moneyOut: 12_000,
			net: -12_000
		};

		const seenIds = new Set<string>();
		let cursor: string | undefined;
		let pages = 0;
		for (;;) {
			const page = await listTransactions(db, { limit: 5, cursor });
			pages += 1;
			expect(page.totalCount).toBe(13);
			// Summary MUST equal the full matching set on every single page (RPT-06)
			expect(page.summary).toEqual(fullSummary);
			for (const t of page.transactions) {
				expect(seenIds.has(t.id)).toBe(false);
				seenIds.add(t.id);
			}
			if (!page.hasMore) break;
			cursor = page.nextCursor ?? undefined;
		}
		expect(pages).toBe(3); // 5 + 5 + 3 = 13
		expect(seenIds.size).toBe(13);
	});

	it('monthly, category, and tag reports match Fixture B verbatim and drill-down matches totals', async () => {
		const fx = await buildFixtureB();

		const monthly = await getMonthlyReport(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30' });
		expect(monthly.rows).toHaveLength(1);
		expect(monthly.rows[0].month).toBe('2026-09');
		expect(monthly.rows[0].summary).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);

		const categories = await getCategoryReport(db, {
			dateFrom: '2026-09-01',
			dateTo: '2026-09-30'
		});
		const catByName = new Map(categories.rows.map((r) => [r.categoryName, r.summary]));
		expect(catByName.get('Groceries')).toEqual(EXPECTED_B_SUMMARIES.categoryGroceries);
		expect(catByName.get('Household')).toEqual(EXPECTED_B_SUMMARIES.categoryHousehold);
		expect(catByName.get('Dining')).toEqual(EXPECTED_B_SUMMARIES.categoryDining);
		expect(categories.total).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);

		// Drill-down for Household matches category report exactly
		const drilldown = await listTransactions(db, {
			dateFrom: '2026-09-01',
			dateTo: '2026-09-30',
			categoryId: fx.household.id
		});
		expect(drilldown.summary).toEqual(EXPECTED_B_SUMMARIES.categoryHousehold);

		// Tag report: per-tag rows and deduplicated combinedSummary
		const tagReport = await getTagReport(db, {
			dateFrom: '2026-09-01',
			dateTo: '2026-09-30',
			tagIds: [fx.movingTag.id, fx.reimbTag.id],
			tagMode: 'any'
		});
		const tagByName = new Map(tagReport.rows.map((r) => [r.tagName, r.summary]));
		expect(tagByName.get('Moving')).toEqual(EXPECTED_B_SUMMARIES.moving);
		expect(tagByName.get('Reimbursable')).toEqual(EXPECTED_B_SUMMARIES.reimbursable);
		expect(tagReport.combinedSummary).toEqual(EXPECTED_B_SUMMARIES.anyMovingReimbursable);

		// Tag report with All mode
		const tagAll = await getTagReport(db, {
			dateFrom: '2026-09-01',
			dateTo: '2026-09-30',
			tagIds: [fx.movingTag.id, fx.reimbTag.id],
			tagMode: 'all'
		});
		expect(tagAll.combinedSummary).toEqual(EXPECTED_B_SUMMARIES.allMovingReimbursable);
	});

	it('adjustAccountBalance posts a cleared adjustment excluded from ordinary activity and no-ops when unchanged', async () => {
		const fx = await buildFixtureB();
		const beforeActivity = (await listTransactions(db)).summary;

		// No-op when target matches current balance (1,250.00)
		const noop = await adjustAccountBalance(db, fx.debit.id, { targetBalance: '1250.00' }, NOW);
		expect(noop.adjustment).toBeNull();
		expect(noop.account.balance).toBe(125_000);

		// Adjust to 1,300.00 -> posts +50.00 cleared adjustment
		const adjusted = await adjustAccountBalance(
			db,
			fx.debit.id,
			{ targetBalance: '1300.00', date: '2026-09-30' },
			NOW
		);
		expect(adjusted.adjustment).not.toBeNull();
		expect(adjusted.adjustment!.kind).toBe('adjustment');
		expect(adjusted.adjustment!.cleared).toBe('cleared');
		expect(adjusted.adjustment!.amount).toBe(5_000);
		expect(adjusted.account.balance).toBe(130_000);

		// Ordinary activity totals remain unaffected
		expect((await listTransactions(db)).summary).toEqual(beforeActivity);
	});
});
