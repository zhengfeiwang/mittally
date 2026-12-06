import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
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
let db: Database.Database;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m2-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
});

afterEach(() => {
	db.close();
	rmSync(dir, { recursive: true, force: true });
});

/** Builds PRD §10 Fixture A through the real service layer. */
function buildFixtureA() {
	const checking = createAccount(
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
	const savings = createAccount(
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

	const salary = createTransaction(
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
	const hotel = createTransaction(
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
	const meal = createTransaction(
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
	const refund = createTransaction(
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
	const supplies = createTransaction(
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
	const transfer = createTransfer(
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

	const tags = listTags(db);
	const tripTag = tags.find((t) => t.name === 'Trip2026')!;
	const reimbTag = tags.find((t) => t.name === 'Reimbursable')!;

	return { checking, savings, salary, hotel, meal, refund, supplies, transfer, tripTag, reimbTag };
}

/** Builds PRD §10 Fixture B (excluding B6 reconciliation, which lands in M3). */
function buildFixtureB() {
	const debit = createAccount(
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
	const credit = createAccount(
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

	const groceries = createCategory(db, 'Groceries', NOW);
	const household = createCategory(db, 'Household', NOW);
	const dining = createCategory(db, 'Dining', NOW);

	const b1 = createTransaction(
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
	const b2 = createTransaction(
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
	const b3 = createTransaction(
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
	const b4 = createTransfer(
		db,
		{
			fromAccountId: debit.id,
			toAccountId: credit.id,
			date: '2026-09-20',
			amount: '250.00'
		},
		NOW
	);
	const b5 = createTransaction(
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

	const tags = listTags(db);
	const movingTag = tags.find((t) => t.name === 'Moving')!;
	const reimbTag = tags.find((t) => t.name === 'Reimbursable')!;

	return { debit, credit, groceries, household, dining, b1, b2, b3, b4, b5, movingTag, reimbTag };
}

describe('PRD §10 Acceptance Checks 1–12 (Fixture A)', () => {
	it('verifies Fixture A balances and all 6 expected summary rows verbatim', () => {
		const fx = buildFixtureA();
		const { accounts, combinedBalance } = listAccounts(db);
		const byName = new Map(accounts.map((a) => [a.name, a.balance]));
		expect(byName.get('Checking')).toBe(EXPECTED_BALANCES.checking);
		expect(byName.get('Savings')).toBe(EXPECTED_BALANCES.savings);
		expect(combinedBalance).toBe(EXPECTED_BALANCES.combined);

		expect(listTransactions(db).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);
		expect(getTagDetail(db, fx.tripTag.id).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
		expect(getTagDetail(db, fx.reimbTag.id).summary).toEqual(EXPECTED_SUMMARIES.reimbursable);
		expect(
			listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'any' }).summary
		).toEqual(EXPECTED_SUMMARIES.anyTrip2026Reimbursable);
		expect(
			listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'all' }).summary
		).toEqual(EXPECTED_SUMMARIES.allTrip2026Reimbursable);
		expect(getTagDetail(db, fx.tripTag.id, { accountId: fx.savings.id }).summary).toEqual(
			EXPECTED_SUMMARIES.trip2026SavingsOnly
		);
		// Savings register still finds its tagged transfer even though ordinary summary is 0
		expect(getTagDetail(db, fx.tripTag.id, { accountId: fx.savings.id }).transactions).toHaveLength(
			1
		);
	});

	it('Check 1 & 2: tag identity, case-insensitive match, no substring or #note matches', () => {
		const fx = buildFixtureA();
		// Adding Trip2026 again to Hotel keeps one membership
		bulkUpdateTags(db, { transactionIds: [fx.hotel.id], addTagIds: [fx.tripTag.id] });
		expect(getTransaction(db, fx.hotel.id)!.lines[0].tags).toHaveLength(1);
		expect(getTagDetail(db, fx.tripTag.id).summary).toEqual(EXPECTED_SUMMARIES.trip2026);

		// Creating trip2026 selects existing tag
		const found = findOrCreateTag(db, 'trip2026', NOW);
		expect(found.created).toBe(false);
		expect(found.tag.id).toBe(fx.tripTag.id);

		// Separate Trip20260 tag and #Trip2026 in untagged note do not match Trip2026
		createTransaction(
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
		createTransaction(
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
		expect(getTagDetail(db, fx.tripTag.id).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
	});

	it('Check 3: empty tag selection vs Untagged filter (mutually exclusive)', () => {
		const fx = buildFixtureA();
		expect(listTransactions(db, { tagIds: [] }).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);

		// Only Salary (+500) is untagged ordinary activity
		const untagged = listTransactions(db, { untagged: true });
		expect(untagged.summary).toEqual({
			count: 1,
			transactionCount: 1,
			moneyIn: 50_000,
			moneyOut: 0,
			net: 50_000
		});

		// Combining untagged + tagIds is rejected
		expect(() => listTransactions(db, { untagged: true, tagIds: [fx.tripTag.id] })).toThrow(
			AppError
		);
	});

	it('Check 4: rename, archive, restore tag without altering memberships or totals', () => {
		const fx = buildFixtureA();
		const renamed = renameTag(db, fx.tripTag.id, 'Summer Trip', NOW);
		expect(renamed.id).toBe(fx.tripTag.id);
		expect(renamed.name).toBe('Summer Trip');

		// Cannot rename onto another existing tag
		expect(() => renameTag(db, fx.tripTag.id, 'reimbursable', NOW)).toThrow(AppError);
		// Cannot delete used tag
		expect(() => deleteTag(db, fx.tripTag.id)).toThrow(AppError);

		archiveTag(db, fx.tripTag.id, NOW);
		expect(getTagDetail(db, fx.tripTag.id).summary).toEqual(EXPECTED_SUMMARIES.trip2026);
		// Archived tag cannot be assigned to new entries
		expect(() =>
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
		).toThrow(AppError);

		restoreTag(db, fx.tripTag.id, NOW);
		expect(() =>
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
		).not.toThrow();
	});

	it('Check 5 & 6: edit amount and remove tag membership update balances and totals accurately', () => {
		const fx = buildFixtureA();
		// Check 5: change Hotel to -100.00
		updateTransaction(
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
		const checkingAfter = listAccounts(db).accounts.find((a) => a.id === fx.checking.id)!;
		expect(checkingAfter.balance).toBe(115_000);
		expect(getTagDetail(db, fx.tripTag.id).summary.net).toBe(-11_000);

		// Check 6 (restore hotel to -120 first, then remove Trip2026 from meal)
		const h2 = getTransaction(db, fx.hotel.id)!;
		updateTransaction(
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
		bulkUpdateTags(db, { transactionIds: [fx.meal.id], removeTagIds: [fx.tripTag.id] });
		expect(getTagDetail(db, fx.tripTag.id).summary.net).toBe(-10_000);
		expect(
			listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'any' }).summary.net
		).toBe(-17_000);
		expect(
			listTransactions(db, { tagIds: [fx.tripTag.id, fx.reimbTag.id], tagMode: 'all' }).summary.net
		).toBe(0);
		expect(listAccounts(db).accounts.find((a) => a.id === fx.checking.id)!.balance).toBe(113_000);
	});

	it('Check 7: two distinct equal-amount tagged purchases both count', () => {
		const fx = buildFixtureA();
		const tag = findOrCreateTag(db, 'Coffee', NOW).tag;
		createTransaction(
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
		createTransaction(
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
		expect(getTagDetail(db, tag.id).summary).toEqual({
			count: 2,
			transactionCount: 2,
			moneyIn: 0,
			moneyOut: 2_000,
			net: -2_000
		});
	});

	it('Check 8 & 9: transfer edit, failure-injection atomicity, bulk tag mirroring, and delete', () => {
		const fx = buildFixtureA();

		// Inject failure between updating both transfer sides → neither side changes
		expect(() =>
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
		).toThrow('simulated disk failure');
		expect(getTransfer(db, fx.transfer.transferId)!.amount).toBe(20_000);

		// Valid edit to 250.00 updates both sides; combined balance and ordinary activity unchanged
		const updated = updateTransfer(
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
		expect(listAccounts(db).combinedBalance).toBe(EXPECTED_BALANCES.combined);
		expect(listTransactions(db).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);

		// Bulk-tagging one side of a transfer mirrors to both sides (TAG-07)
		bulkUpdateTags(db, {
			transactionIds: [updated.fromTransactionId],
			addTagIds: [fx.reimbTag.id]
		});
		const fromTxn = getTransaction(db, updated.fromTransactionId)!;
		const toTxn = getTransaction(db, updated.toTransactionId)!;
		expect(fromTxn.lines[0].tags.map((t) => t.id)).toEqual(toTxn.lines[0].tags.map((t) => t.id));

		// Deleting transfer removes both sides; balances adjust, ordinary activity unchanged
		deleteTransfer(db, fx.transfer.transferId);
		expect(getTransfer(db, fx.transfer.transferId)).toBeNull();
		expect(listAccounts(db).accounts.find((a) => a.id === fx.checking.id)!.balance).toBe(133_000);
		expect(listAccounts(db).accounts.find((a) => a.id === fx.savings.id)!.balance).toBe(20_000);
		expect(listTransactions(db).summary).toEqual(EXPECTED_SUMMARIES.allOrdinary);
	});

	it('Check 10 & 11 & 12: credit card payment, inclusive date bounds, and archiving history', () => {
		const fx = buildFixtureA();
		// Check 10: Credit card purchase -50.00 + payment 50.00 from Checking
		const card = createAccount(
			db,
			{ name: 'Card', class: 'credit', type: 'credit_card', openingDate: '2026-08-01' },
			NOW
		);
		createTransaction(
			db,
			{ accountId: card.id, date: '2026-08-19', direction: 'out', amount: '50.00' },
			NOW
		);
		createTransfer(
			db,
			{ fromAccountId: fx.checking.id, toAccountId: card.id, date: '2026-08-20', amount: '50.00' },
			NOW
		);
		expect(listAccounts(db).accounts.find((a) => a.id === card.id)!.balance).toBe(0);
		expect(listTransactions(db, { accountId: card.id }).summary.moneyOut).toBe(5_000);

		// Check 11: inclusive start/end bounds
		const bounded = listTransactions(db, { dateFrom: '2026-08-10', dateTo: '2026-08-12' });
		expect(bounded.summary).toEqual({
			count: 2,
			transactionCount: 2,
			moneyIn: 0,
			moneyOut: 15_000,
			net: -15_000
		});

		// Check 12: archive account & category — historical totals & combined balance do not shrink
		const combinedBefore = listAccounts(db).combinedBalance;
		const { warning } = archiveAccount(db, fx.savings.id, NOW);
		expect(warning).toContain('nonzero balance');
		expect(listAccounts(db).combinedBalance).toBe(combinedBefore);
		// Archived account rejects edits until reopened (ACC-07)
		expect(() =>
			createTransaction(
				db,
				{ accountId: fx.savings.id, date: '2026-08-20', direction: 'in', amount: '10.00' },
				NOW
			)
		).toThrow(AppError);
		restoreAccount(db, fx.savings.id, NOW);

		// Unused account & category can be deleted; used cannot
		const unusedAcc = createAccount(db, { name: 'Temp', class: 'cash', type: 'wallet' }, NOW);
		expect(() => deleteAccount(db, unusedAcc.id)).not.toThrow();
		expect(() => deleteAccount(db, fx.checking.id)).toThrow(AppError);

		const cat = createCategory(db, 'Travel', NOW);
		renameCategory(db, cat.id, 'Trips', NOW);
		archiveCategory(db, cat.id, NOW);
		expect(() => deleteCategory(db, cat.id)).not.toThrow();
	});

	it('supports opening-balance updates, stale-edit 409 CONFLICT, and idempotent creates', () => {
		const fx = buildFixtureA();
		// Opening balance edit
		const updatedAcc = updateOpeningBalance(
			db,
			fx.checking.id,
			{ openingDate: '2026-08-01', openingBalance: '1100.00' },
			NOW
		);
		expect(updatedAcc.balance).toBe(123_000);

		// Stale-edit 409 CONFLICT with current record
		updateTransaction(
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
			updateTransaction(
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
		const first = runIdempotent(db, key, 201, () =>
			createTransaction(
				db,
				{ accountId: fx.checking.id, date: '2026-08-21', direction: 'out', amount: '9.99' },
				NOW
			)
		);
		const second = runIdempotent(db, key, 201, () =>
			createTransaction(
				db,
				{ accountId: fx.checking.id, date: '2026-08-21', direction: 'out', amount: '9.99' },
				NOW
			)
		);
		expect(first.replayed).toBe(false);
		expect(second.replayed).toBe(true);
		expect(second.body.id).toBe(first.body.id);

		// Delete ordinary transaction removes it cleanly
		deleteTransaction(db, first.body.id);
		expect(getTransaction(db, first.body.id)).toBeNull();
	});
});

describe('PRD §10 Acceptance Checks 18–22 (Fixture B: splits, per-line tags, credit, payees)', () => {
	it('verifies Fixture B balances (pre-reconcile) and all 9 summary rows verbatim', () => {
		const fx = buildFixtureB();
		const byName = new Map(listAccounts(db).accounts.map((a) => [a.name, a.balance]));
		// Pre-B6 (-10 adjustment lands in M3): Debit is 1,250.00, Credit is -120.00
		expect(byName.get('Debit Card')).toBe(125_000);
		expect(byName.get('Credit Card')).toBe(EXPECTED_B_BALANCES.creditCard);

		expect(listTransactions(db).summary).toEqual(EXPECTED_B_SUMMARIES.allOrdinary);
		expect(getTagDetail(db, fx.movingTag.id).summary).toEqual(EXPECTED_B_SUMMARIES.moving);
		expect(getTagDetail(db, fx.reimbTag.id).summary).toEqual(EXPECTED_B_SUMMARIES.reimbursable);
		expect(
			listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'any' }).summary
		).toEqual(EXPECTED_B_SUMMARIES.anyMovingReimbursable);
		expect(
			listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'all' }).summary
		).toEqual(EXPECTED_B_SUMMARIES.allMovingReimbursable);
		expect(getTagDetail(db, fx.movingTag.id, { accountId: fx.credit.id }).summary).toEqual(
			EXPECTED_B_SUMMARIES.movingCreditCardOnly
		);
		expect(listTransactions(db, { categoryId: fx.groceries.id }).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryGroceries
		);
		expect(listTransactions(db, { categoryId: fx.household.id }).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryHousehold
		);
		expect(listTransactions(db, { categoryId: fx.dining.id }).summary).toEqual(
			EXPECTED_B_SUMMARIES.categoryDining
		);
	});

	it('Check 18: unbalanced split is rejected with remaining amount and persists nothing', () => {
		const fx = buildFixtureB();
		const countBefore = listTransactions(db).transactions.length;
		expect(() =>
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
		).toThrow(/remaining/i);
		expect(listTransactions(db).transactions).toHaveLength(countBefore);
	});

	it('Check 19: per-line All(Moving, Reimbursable) is zero when tags are on different lines', () => {
		const fx = buildFixtureB();
		updateTransaction(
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
			listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'all' }).summary
				.count
		).toBe(0);
		expect(
			listTransactions(db, { tagIds: [fx.movingTag.id, fx.reimbTag.id], tagMode: 'any' }).summary
				.count
		).toBe(5);
	});

	it('Check 20: split edit atomicity — injected failure leaves original lines and tags intact', () => {
		const fx = buildFixtureB();
		expect(() =>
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
		).toThrow('simulated failure mid-split');

		const intact = getTransaction(db, fx.b1.id)!;
		expect(intact.lines).toHaveLength(2);
		expect(intact.lines[1].tags.map((t) => t.name)).toEqual(['Moving']);
	});

	it('Check 22: payees case-match, last-used category prefill, rename, and merge', () => {
		const fx = buildFixtureB();
		const found = findOrCreatePayee(db, 'supermarket', NOW);
		expect(found.created).toBe(false);
		expect(found.payee.name).toBe('Supermarket');
		// B3 was single-line Household for Supermarket → lastCategoryId is Household
		expect(found.payee.lastCategoryId).toBe(fx.household.id);

		// Create duplicate payee "Super Market" with a transaction, then merge into Supermarket
		const dupTxn = createTransaction(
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
		const balanceBefore = listAccounts(db).combinedBalance;
		const summaryBefore = listTransactions(db).summary;

		const dupPayee = listPayees(db).find((p) => p.name === 'Super Market')!;
		const merged = mergePayee(db, dupPayee.id, found.payee.id, NOW);
		expect(merged.reassignedCount).toBe(1);
		expect(getTransaction(db, dupTxn.id)!.payeeId).toBe(found.payee.id);
		expect(listPayees(db).some((p) => p.id === dupPayee.id)).toBe(false);
		expect(listAccounts(db).combinedBalance).toBe(balanceBefore);
		expect(listTransactions(db).summary).toEqual(summaryBefore);

		// Rename preserves references
		const renamed = renamePayee(db, found.payee.id, 'Supermarket CN', NOW);
		expect(getTransaction(db, dupTxn.id)!.payeeName).toBe(renamed.name);
	});
});
