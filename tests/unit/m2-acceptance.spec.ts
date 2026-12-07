import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DbClient } from '$lib/server/db/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import {
	archiveAccount,
	createAccount,
	deleteAccount,
	listAccounts,
	restoreAccount,
	updateOpeningBalance
} from '$lib/server/services/accounts';
import {
	archiveCategory,
	createCategory,
	deleteCategory,
	renameCategory
} from '$lib/server/services/categories';
import { AppError } from '$lib/server/services/errors';
import { runIdempotent } from '$lib/server/services/idempotency';
import {
	findOrCreatePayee,
	listPayees,
	mergePayee,
	renamePayee
} from '$lib/server/services/payees';
import {
	archiveTag,
	bulkUpdateTags,
	deleteTag,
	findOrCreateTag,
	listTags,
	renameTag,
	restoreTag
} from '$lib/server/services/tags';
import {
	createTransaction,
	deleteTransaction,
	getTagDetail,
	getTransaction,
	listTransactions,
	updateTransaction
} from '$lib/server/services/transactions';
import {
	createTransfer,
	deleteTransfer,
	getTransfer,
	updateTransfer
} from '$lib/server/services/transfers';
import {
	EXPECTED_B_BALANCES,
	EXPECTED_B_SUMMARIES,
	EXPECTED_BALANCES,
	EXPECTED_SUMMARIES
} from '../fixtures/prd-section-10';

const NOW = new Date('2026-09-25T04:00:00Z'); // 2026-09-25 12:00 Asia/Shanghai

let dir: string;
let db: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m2-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
});

afterEach(async () => {
	await db.close();
	rmSync(dir, { recursive: true, force: true });
});

/** Builds PRD §10 Fixture A through the real service layer. */
async function buildFixtureA() {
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

	const salary = await createTransaction(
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
	const hotel = await createTransaction(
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
	const meal = await createTransaction(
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
	const refund = await createTransaction(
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
	const supplies = await createTransaction(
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
	const transfer = await createTransfer(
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

	const tags = await listTags(db);
	const tripTag = tags.find((t) => t.name === 'Trip2026')!;
	const reimbTag = tags.find((t) => t.name === 'Reimbursable')!;

	return { checking, savings, salary, hotel, meal, refund, supplies, transfer, tripTag, reimbTag };
}

/** Builds PRD §10 Fixture B (excluding B6 reconciliation, which lands in M3). */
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
				{ direction: 'out', amount: '200.00', categoryId: groceries.id, tagIds: [] },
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

describe('PRD §10 Acceptance Checks 1–12 (Fixture A)', () => {
	it('verifies Fixture A balances and all 6 expected summary rows verbatim', async () => {
		const fx = await buildFixtureA();
		const { accounts, combinedBalance } = await listAccounts(db);
		const byName = new Map(accounts.map((a) => [a.name, a.balance]));
		expect(byName.get('Checking')).toBe(EXPECTED_BALANCES.checking);
		expect(byName.get('Savings')).toBe(EXPECTED_BALANCES.savings);
		expect(combinedBalance).toBe(EXPECTED_BALANCES.combined);

		expect((await listTransactions(db)).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);
		expect((await getTagDetail(db, fx.tripTag.id)).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
		expect((await getTagDetail(db, fx.reimbTag.id)).summary).toEqual(
			EXPECTED_SUMMARIES.reimbursable
		);
		expect(
			(await listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'any' }))
				.summary
		).toEqual(EXPECTED_SUMMARIES.anyTrip2026Reimbursable);
		expect(
			(await listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'all' }))
				.summary
		).toEqual(EXPECTED_SUMMARIES.allTrip2026Reimbursable);
		expect((await getTagDetail(db, fx.tripTag.id, { accountId: fx.savings.id })).summary).toEqual(
			EXPECTED_SUMMARIES.trip2026SavingsOnly
		);
		// Savings register still finds its tagged transfer even though ordinary summary is 0
		expect(
			(await getTagDetail(db, fx.tripTag.id, { accountId: fx.savings.id })).transactions
		).toHaveLength(1);
	});

	it('Check 1 & 2: tag identity, case-insensitive match, no substring or #note matches', async () => {
		const fx = await buildFixtureA();
		// Adding Trip2026 again to Hotel keeps one membership
		await bulkUpdateTags(db, { transactionIds: [fx.hotel.id], addTagIds: [fx.tripTag.id] });
		expect((await getTransaction(db, fx.hotel.id))!.lines[0].tags).toHaveLength(1);
		expect((await getTagDetail(db, fx.tripTag.id)).summary).toEqual(EXPECTED_SUMMARIES.trip2026);

		// Creating trip2026 selects existing tag
		const found = await findOrCreateTag(db, 'trip2026', NOW);
		expect(found.created).toBe(false);
		expect(found.tag.id).toBe(fx.tripTag.id);

		// Separate Trip20260 tag and #Trip2026 in untagged note do not match Trip2026
		await createTransaction(
			db,
			{
				accountId: fx.checking.id,
				date: '2026-08-19',
				direction: 'out',
				amount: '10.00',
				payee: 'Extra1',
				newTagNames: ['Trip20260']
			},
			NOW
		);
		await createTransaction(
			db,
			{
				accountId: fx.checking.id,
				date: '2026-08-19',
				direction: 'out',
				amount: '15.00',
				payee: 'Extra2',
				notes: '#Trip2026 in notes'
			},
			NOW
		);
		expect((await getTagDetail(db, fx.tripTag.id)).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
	});

	it('Check 3: empty tag selection vs Untagged filter (mutually exclusive)', async () => {
		const fx = await buildFixtureA();
		expect((await listTransactions(db, { tagIds: [] })).summary).toEqual(
			EXPECTED_SUMMARIES.allOrdinary
		);

		// Only Salary (+500) is untagged ordinary activity
		const untagged = await listTransactions(db, { untagged: true });
		expect(untagged.summary).toEqual({
			count: 1,
			transactionCount: 1,
			moneyIn: 50_000,
			moneyOut: 0,
			net: 50_000
		});

		// Combining untagged + tagIds is rejected
		await expect(listTransactions(db, { untagged: true, tagIds: [fx.tripTag.id] })).rejects.toThrow(
			AppError
		);
	});

	it('Check 4: rename, archive, restore tag without altering memberships or totals', async () => {
		const fx = await buildFixtureA();
		const renamed = await renameTag(db, fx.tripTag.id, 'Summer Trip', NOW);
		expect(renamed.id).toBe(fx.tripTag.id);
		expect(renamed.name).toBe('Summer Trip');

		// Cannot rename onto another existing tag
		await expect(renameTag(db, fx.tripTag.id, 'reimbursable', NOW)).rejects.toThrow(AppError);
		// Cannot delete used tag
		await expect(deleteTag(db, fx.tripTag.id)).rejects.toThrow(AppError);

		await archiveTag(db, fx.tripTag.id, NOW);
		expect((await getTagDetail(db, fx.tripTag.id)).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
		// Archived tag cannot be assigned to new entries
		await expect(
			createTransaction(
				db,
				{
					accountId: fx.checking.id,
					date: '2026-08-20',
					direction: 'out',
					amount: '5.00',
					tagIds: [fx.tripTag.id]
				},
				NOW
			)
		).rejects.toThrow(AppError);

		await restoreTag(db, fx.tripTag.id, NOW);
		await expect(
			createTransaction(
				db,
				{
					accountId: fx.checking.id,
					date: '2026-08-20',
					direction: 'out',
					amount: '5.00',
					tagIds: [fx.tripTag.id]
				},
				NOW
			)
		).resolves.toBeDefined();
	});

	it('Check 5 & 6: edit amount and remove tag membership update balances and totals accurately', async () => {
		const fx = await buildFixtureA();
		// Check 5: change Hotel to -100.00
		await updateTransaction(
			db,
			fx.hotel.id,
			{
				accountId: fx.checking.id,
				date: '2026-08-10',
				direction: 'out',
				amount: '100.00',
				payee: 'Hotel',
				tagIds: [fx.tripTag.id]
			},
			fx.hotel.version,
			NOW
		);
		const checkingAfter = (await listAccounts(db)).accounts.find((a) => a.id === fx.checking.id)!;
		expect(checkingAfter.balance).toBe(115_000);
		expect((await getTagDetail(db, fx.tripTag.id)).summary.net).toBe(-11_000);

		// Check 6 (restore hotel to -120 first, then remove Trip2026 from meal)
		const h2 = (await getTransaction(db, fx.hotel.id))!;
		await updateTransaction(
			db,
			h2.id,
			{
				accountId: fx.checking.id,
				date: '2026-08-10',
				direction: 'out',
				amount: '120.00',
				payee: 'Hotel',
				tagIds: [fx.tripTag.id]
			},
			h2.version,
			NOW
		);
		await bulkUpdateTags(db, { transactionIds: [fx.meal.id], removeTagIds: [fx.tripTag.id] });
		expect((await getTagDetail(db, fx.tripTag.id)).summary.net).toBe(-10_000);
		expect(
			(await listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'any' }))
				.summary.net
		).toBe(-17_000);
		expect(
			(await listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'all' }))
				.summary.net
		).toBe(0);
		expect((await listAccounts(db)).accounts.find((a) => a.id === fx.checking.id)!.balance).toBe(
			113_000
		);
	});

	it('Check 7: two distinct equal-amount tagged purchases both count', async () => {
		const fx = await buildFixtureA();
		const tag = (await findOrCreateTag(db, 'Coffee', NOW)).tag;
		await createTransaction(
			db,
			{
				accountId: fx.checking.id,
				date: '2026-08-20',
				direction: 'out',
				amount: '10.00',
				tagIds: [tag.id]
			},
			NOW
		);
		await createTransaction(
			db,
			{
				accountId: fx.checking.id,
				date: '2026-08-20',
				direction: 'out',
				amount: '10.00',
				tagIds: [tag.id]
			},
			NOW
		);
		expect((await getTagDetail(db, tag.id)).summary).toEqual({
			count: 2,
			transactionCount: 2,
			moneyIn: 0,
			moneyOut: 2_000,
			net: -2_000
		});
	});

	it('Check 8 & 9: transfer edit, failure-injection atomicity, bulk tag mirroring, and delete', async () => {
		const fx = await buildFixtureA();

		// Inject failure between updating both transfer sides → neither side changes
		await expect(
			updateTransfer(
				db,
				fx.transfer.transferId,
				{
					fromAccountId: fx.checking.id,
					toAccountId: fx.savings.id,
					date: '2026-08-18',
					amount: '250.00',
					tagIds: [fx.tripTag.id]
				},
				fx.transfer.version,
				NOW,
				{
					afterFirstSideWrite: () => {
						throw new Error('simulated disk failure');
					}
				}
			)
		).rejects.toThrow('simulated disk failure');
		expect((await getTransfer(db, fx.transfer.transferId))!.amount).toBe(20_000);

		// Valid edit to 250.00 updates both sides; combined balance and ordinary activity unchanged
		const updated = await updateTransfer(
			db,
			fx.transfer.transferId,
			{
				fromAccountId: fx.checking.id,
				toAccountId: fx.savings.id,
				date: '2026-08-18',
				amount: '250.00',
				tagIds: [fx.tripTag.id]
			},
			fx.transfer.version,
			NOW
		);
		expect(updated.amount).toBe(25_000);
		expect((await listAccounts(db)).combinedBalance).toBe(EXPECTED_BALANCES.combined);
		expect((await listTransactions(db)).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);

		// Bulk-tagging one side of a transfer mirrors to both sides (TAG-07)
		await bulkUpdateTags(db, {
			transactionIds: [updated.fromTransactionId],
			addTagIds: [fx.reimbTag.id]
		});
		const fromTxn = (await getTransaction(db, updated.fromTransactionId))!;
		const toTxn = (await getTransaction(db, updated.toTransactionId))!;
		expect(fromTxn.lines[0].tags.map((t) => t.id)).toEqual(toTxn.lines[0].tags.map((t) => t.id));

		// Deleting transfer removes both sides; balances adjust, ordinary activity unchanged
		await deleteTransfer(db, fx.transfer.transferId);
		expect(await getTransfer(db, fx.transfer.transferId)).toBeNull();
		expect((await listAccounts(db)).accounts.find((a) => a.id === fx.checking.id)!.balance).toBe(
			133_000
		);
		expect((await listAccounts(db)).accounts.find((a) => a.id === fx.savings.id)!.balance).toBe(
			20_000
		);
		expect((await listTransactions(db)).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);
	});

	it('Check 10 & 11 & 12: credit card payment, inclusive date bounds, and archiving history', async () => {
		const fx = await buildFixtureA();
		// Check 10: Credit card purchase -50.00 + payment 50.00 from Checking
		const card = await createAccount(
			db,
			{ name: 'Card', class: 'credit', type: 'credit_card', openingDate: '2026-08-01' },
			NOW
		);
		await createTransaction(
			db,
			{ accountId: card.id, date: '2026-08-19', direction: 'out', amount: '50.00' },
			NOW
		);
		await createTransfer(
			db,
			{ fromAccountId: fx.checking.id, toAccountId: card.id, date: '2026-08-20', amount: '50.00' },
			NOW
		);
		expect((await listAccounts(db)).accounts.find((a) => a.id === card.id)!.balance).toBe(0);
		expect((await listTransactions(db, { accountId: card.id })).summary.moneyOut).toBe(5_000);

		// Check 11: inclusive start/end bounds
		const bounded = await listTransactions(db, { dateFrom: '2026-08-10', dateTo: '2026-08-12' });
		expect(bounded.summary).toEqual({
			count: 2,
			transactionCount: 2,
			moneyIn: 0,
			moneyOut: 15_000,
			net: -15_000
		});

		// Check 12: archive account & category — historical totals & combined balance do not shrink
		const combinedBefore = (await listAccounts(db)).combinedBalance;
		const { warning } = await archiveAccount(db, fx.savings.id, NOW);
		expect(warning).toContain('nonzero balance');
		expect((await listAccounts(db)).combinedBalance).toBe(combinedBefore);
		// Archived account rejects edits until reopened (ACC-07)
		await expect(
			createTransaction(
				db,
				{ accountId: fx.savings.id, date: '2026-08-20', direction: 'in', amount: '10.00' },
				NOW
			)
		).rejects.toThrow(AppError);
		await restoreAccount(db, fx.savings.id, NOW);

		// Unused account & category can be deleted; used cannot
		const unusedAcc = await createAccount(db, { name: 'Temp', class: 'cash', type: 'wallet' }, NOW);
		await expect(deleteAccount(db, unusedAcc.id)).resolves.toBeUndefined();
		await expect(deleteAccount(db, fx.checking.id)).rejects.toThrow(AppError);

		const cat = await createCategory(db, 'Travel', NOW);
		await renameCategory(db, cat.id, 'Trips', NOW);
		await archiveCategory(db, cat.id, NOW);
		await expect(deleteCategory(db, cat.id)).resolves.toBeUndefined();
	});

	it('supports opening-balance updates, stale-edit 409 CONFLICT, and idempotent creates', async () => {
		const fx = await buildFixtureA();
		// Opening balance edit
		const updatedAcc = await updateOpeningBalance(
			db,
			fx.checking.id,
			{ openingDate: '2026-08-01', openingBalance: '1100.00' },
			NOW
		);
		expect(updatedAcc.balance).toBe(123_000);

		// Stale-edit 409 CONFLICT with current record
		await updateTransaction(
			db,
			fx.hotel.id,
			{
				accountId: fx.checking.id,
				date: '2026-08-10',
				direction: 'out',
				amount: '125.00',
				payee: 'Hotel',
				tagIds: [fx.tripTag.id]
			},
			1,
			NOW
		);
		try {
			await updateTransaction(
				db,
				fx.hotel.id,
				{
					accountId: fx.checking.id,
					date: '2026-08-10',
					direction: 'out',
					amount: '130.00',
					payee: 'Hotel',
					tagIds: [fx.tripTag.id]
				},
				1, // stale version!
				NOW
			);
			expect.unreachable('should have thrown 409 CONFLICT');
		} catch (err) {
			expect(err).toBeInstanceOf(AppError);
			const appErr = err as AppError;
			expect(appErr.code).toBe('CONFLICT');
			expect(appErr.status).toBe(409);
			expect((appErr.current as { version: number }).version).toBe(2);
		}

		// Idempotent create replays exact response without double-writing
		const key = 'idem-test-key-1';
		const first = await runIdempotent(db, key, 201, (tx) =>
			createTransaction(
				tx,
				{ accountId: fx.checking.id, date: '2026-08-21', direction: 'out', amount: '9.99' },
				NOW
			)
		);
		const second = await runIdempotent(db, key, 201, (tx) =>
			createTransaction(
				tx,
				{ accountId: fx.checking.id, date: '2026-08-21', direction: 'out', amount: '9.99' },
				NOW
			)
		);
		expect(first.replayed).toBe(false);
		expect(second.replayed).toBe(true);
		expect(second.body.id).toBe(first.body.id);

		// Delete ordinary transaction removes it cleanly
		await deleteTransaction(db, first.body.id);
		expect(await getTransaction(db, first.body.id)).toBeNull();
	});
});

describe('PRD §10 Acceptance Checks 18–22 (Fixture B: splits, per-line tags, credit, payees)', () => {
	it('verifies Fixture B balances (pre-reconcile) and all 9 summary rows verbatim', async () => {
		const fx = await buildFixtureB();
		const byName = new Map((await listAccounts(db)).accounts.map((a) => [a.name, a.balance]));
		// Pre-B6 (-10 adjustment lands in M3): Debit is 1,250.00, Credit is -120.00
		expect(byName.get('Debit Card')).toBe(125_000);
		expect(byName.get('Credit Card')).toBe(EXPECTED_B_BALANCES.creditCard);

		expect((await listTransactions(db)).summary).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);
		expect((await getTagDetail(db, fx.movingTag.id)).summary).toEqual(EXPECTED_B_SUMMARIES.moving);
		expect((await getTagDetail(db, fx.reimbTag.id)).summary).toEqual(
			EXPECTED_B_SUMMARIES.reimbursable
		);
		expect(
			(await listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'any' }))
				.summary
		).toEqual(EXPECTED_B_SUMMARIES.anyMovingReimbursable);
		expect(
			(await listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'all' }))
				.summary
		).toEqual(EXPECTED_B_SUMMARIES.allMovingReimbursable);
		expect((await getTagDetail(db, fx.movingTag.id, { accountId: fx.credit.id })).summary).toEqual(
			EXPECTED_B_SUMMARIES.movingCreditCardOnly
		);
		expect((await listTransactions(db, { categoryId: fx.groceries.id })).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryGroceries
		);
		expect((await listTransactions(db, { categoryId: fx.household.id })).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryHousehold
		);
		expect((await listTransactions(db, { categoryId: fx.dining.id })).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryDining
		);
	});

	it('Check 18: unbalanced split is rejected with remaining amount and persists nothing', async () => {
		const fx = await buildFixtureB();
		const countBefore = (await listTransactions(db)).transactions.length;
		await expect(
			createTransaction(
				db,
				{
					accountId: fx.credit.id,
					date: '2026-09-22',
					direction: 'out',
					amount: '300.00',
					lines: [
						{ direction: 'out', amount: '200.00', categoryId: fx.groceries.id },
						{ direction: 'out', amount: '90.00', categoryId: fx.household.id }
					]
				},
				NOW
			)
		).rejects.toThrow(/remaining/i);
		expect((await listTransactions(db)).transactions).toHaveLength(countBefore);
	});

	it('Check 19: per-line All(Moving, Reimbursable) is zero when tags are on different lines', async () => {
		const fx = await buildFixtureB();
		await updateTransaction(
			db,
			fx.b5.id,
			{
				accountId: fx.credit.id,
				date: '2026-09-21',
				direction: 'out',
				amount: '120.00',
				payee: 'Restaurant',
				lines: [
					{
						direction: 'out',
						amount: '80.00',
						categoryId: fx.dining.id,
						tagIds: [fx.movingTag.id]
					},
					{ direction: 'out', amount: '40.00', categoryId: fx.dining.id, tagIds: [fx.reimbTag.id] }
				]
			},
			fx.b5.version,
			NOW
		);
		expect(
			(await listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'all' }))
				.summary.count
		).toBe(0);
		expect(
			(await listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'any' }))
				.summary.count
		).toBe(5);
	});

	it('Check 20: split edit atomicity — injected failure leaves original lines and tags intact', async () => {
		const fx = await buildFixtureB();
		await expect(
			updateTransaction(
				db,
				fx.b1.id,
				{
					accountId: fx.credit.id,
					date: '2026-09-03',
					direction: 'out',
					amount: '300.00',
					payee: 'Supermarket',
					lines: [{ direction: 'out', amount: '300.00', categoryId: fx.groceries.id }]
				},
				fx.b1.version,
				NOW,
				{
					afterHeaderWrite: () => {
						throw new Error('simulated failure mid-split');
					}
				}
			)
		).rejects.toThrow('simulated failure mid-split');

		const intact = (await getTransaction(db, fx.b1.id))!;
		expect(intact.lines).toHaveLength(2);
		expect(intact.lines[1].tags.map((t) => t.name)).toEqual(['Moving']);
	});

	it('Check 22: payees case-match, last-used category prefill, rename, and merge', async () => {
		const fx = await buildFixtureB();
		const found = await findOrCreatePayee(db, 'supermarket', NOW);
		expect(found.created).toBe(false);
		expect(found.payee.name).toBe('Supermarket');
		// B3 was single-line Household for Supermarket → lastCategoryId is Household
		expect(found.payee.lastCategoryId).toBe(fx.household.id);

		// Create duplicate payee "Super Market" with a transaction, then merge into Supermarket
		const dupTxn = await createTransaction(
			db,
			{
				accountId: fx.debit.id,
				date: '2026-09-22',
				direction: 'out',
				amount: '25.00',
				payee: 'Super Market',
				categoryId: fx.groceries.id
			},
			NOW
		);
		const balanceBefore = (await listAccounts(db)).combinedBalance;
		const summaryBefore = (await listTransactions(db)).summary;

		const dupPayee = (await listPayees(db)).find((p) => p.name === 'Super Market')!;
		const merged = await mergePayee(db, dupPayee.id, found.payee.id, NOW);
		expect(merged.reassignedCount).toBe(1);
		expect((await getTransaction(db, dupTxn.id))!.payeeId).toBe(found.payee.id);
		expect((await listPayees(db)).some((p) => p.id === dupPayee.id)).toBe(false);
		expect((await listAccounts(db)).combinedBalance).toBe(balanceBefore);
		expect((await listTransactions(db)).summary).toEqual(summaryBefore);

		// Rename preserves references
		const renamed = await renamePayee(db, found.payee.id, 'Supermarket CN', NOW);
		expect((await getTransaction(db, dupTxn.id))!.payeeName).toBe(renamed.name);
	});
});
