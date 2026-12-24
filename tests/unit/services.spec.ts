import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DbClient } from '$lib/server/db/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import { createAccount, listAccounts, updateAccount } from '$lib/server/services/accounts';
import { createCategory } from '$lib/server/services/categories';
import { AppError } from '$lib/server/services/errors';
import { findOrCreateTag, listTags } from '$lib/server/services/tags';
import {
	createTransaction,
	getTagDetail,
	listTransactions
} from '$lib/server/services/transactions';

const NOW = new Date('2026-09-20T04:00:00Z'); // 2026-09-20 12:00 Asia/Shanghai

let dir: string;
let db: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-svc-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
});

afterEach(async () => {
	await db.close();
	rmSync(dir, { recursive: true, force: true });
});

describe('accounts service', () => {
	it('creates cash and credit accounts with opening balances and computes combined balance', async () => {
		const checking = await createAccount(
			db,
			{
				name: 'Debit Card',
				class: 'cash',
				type: 'debit_card',
				notes: 'Last 4: 8888',
				openingDate: '2026-09-01',
				openingBalance: '1000.00'
			},
			NOW
		);
		const visa = await createAccount(
			db,
			{
				name: 'Visa',
				class: 'credit',
				type: 'credit_card',
				openingDate: '2026-09-01',
				openingBalance: '-250.50'
			},
			NOW
		);
		const emptyWallet = await createAccount(
			db,
			{
				name: 'Wallet',
				class: 'cash',
				type: 'wallet',
				openingBalance: '0'
			},
			NOW
		);

		expect(checking.balance).toBe(100_000);
		expect(checking.clearedBalance).toBe(100_000);
		expect(checking.openingDate).toBe('2026-09-01');
		expect(checking.notes).toBe('Last 4: 8888');
		const updatedNotes = await updateAccount(db, checking.id, { notes: 'Updated note' }, NOW);
		expect(updatedNotes.notes).toBe('Updated note');
		expect(visa.balance).toBe(-25_050);
		expect(emptyWallet.balance).toBe(0);
		expect(emptyWallet.openingDate).toBeNull();

		const listed = await listAccounts(db);
		expect(listed.accounts).toHaveLength(3);
		expect(listed.combinedBalance).toBe(74_950);
		expect(listed.includesArchived).toBe(true);
	});

	it('allows same bank name across different class/type, rejects duplicate within same class/type', async () => {
		await createAccount(db, { name: 'CMB', class: 'cash', type: 'debit_card' }, NOW);

		// Same name + same class + same type is rejected (case-insensitively)
		await expect(
			createAccount(db, { name: ' cmb ', class: 'cash', type: 'debit_card' }, NOW)
		).rejects.toThrow(AppError);

		// Same bank name under credit card or savings is allowed
		await expect(
			createAccount(db, { name: 'CMB', class: 'credit', type: 'credit_card' }, NOW)
		).resolves.toBeDefined();
		await expect(
			createAccount(db, { name: 'CMB', class: 'cash', type: 'savings' }, NOW)
		).resolves.toBeDefined();

		// Invalid class/type combination still rejected
		await expect(
			createAccount(db, { name: 'Bad', class: 'cash', type: 'credit_card' }, NOW)
		).rejects.toThrow(AppError);
	});

	it('rejects future opening dates and invalid amounts', async () => {
		await expect(
			createAccount(
				db,
				{
					name: 'Future',
					class: 'cash',
					type: 'wallet',
					openingDate: '2026-09-21',
					openingBalance: '10'
				},
				NOW
			)
		).rejects.toThrow(AppError);

		await expect(
			createAccount(
				db,
				{
					name: 'BadAmt',
					class: 'cash',
					type: 'wallet',
					openingBalance: '12.345'
				},
				NOW
			)
		).rejects.toThrow(AppError);
	});
});

describe('transactions and tags services (M1 core workflow)', () => {
	it('records purchase and refund with inline tags and computes exact money in/out/net', async () => {
		const checking = await createAccount(
			db,
			{
				name: 'Checking',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-01',
				openingBalance: '500.00'
			},
			NOW
		);

		const purchase = await createTransaction(
			db,
			{
				accountId: checking.id,
				date: '2026-09-10',
				direction: 'out',
				amount: '100.00',
				payee: 'Hotel',
				notes: 'Night 1 #NotATag',
				newTagNames: ['Trip2026', 'trip2026']
			},
			NOW
		);

		// Case-insensitive dedupe: only one tag created and attached once (TAG-02, TAG-03)
		expect(purchase.amount).toBe(-10_000);
		expect(purchase.lines).toHaveLength(1);
		expect(purchase.lines[0].tags).toHaveLength(1);
		const tripTag = purchase.lines[0].tags[0];
		expect(tripTag.name).toBe('Trip2026');

		// Refund of 20.00 with the same tag (referenced by case-variant name)
		const refund = await createTransaction(
			db,
			{
				accountId: checking.id,
				date: '2026-09-12',
				direction: 'in',
				amount: '20.00',
				payee: 'Hotel',
				newTagNames: ['TRIP2026']
			},
			NOW
		);
		expect(refund.amount).toBe(2_000);
		expect(refund.lines[0].tags[0].id).toBe(tripTag.id);

		// Balance reflects opening (500) - 100 + 20 = 420.00
		const { accounts } = await listAccounts(db);
		expect(accounts[0].balance).toBe(42_000);

		// Tag totals: moneyOut 100, moneyIn 20, signed net -80 (PRD §6.3)
		const detail = await getTagDetail(db, tripTag.id);
		expect(detail.summary).toEqual({
			count: 2,
			transactionCount: 2,
			moneyIn: 2_000,
			moneyOut: 10_000,
			net: -8_000
		});
		expect(detail.transactions).toHaveLength(2);

		// Tag list totals match detail totals
		const tags = await listTags(db);
		expect(tags).toHaveLength(1);
		expect(tags[0].summary).toEqual(detail.summary);

		// Hashtag in notes is not a tag (TAG-04)
		expect(tags.some((t) => t.name.toLowerCase().includes('notatag'))).toBe(false);
	});

	it('rejects entries before opening date, future dates, zero/invalid amounts, and # in tag names', async () => {
		const checking = await createAccount(
			db,
			{
				name: 'Checking',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-10',
				openingBalance: '100.00'
			},
			NOW
		);

		// Before opening date
		await expect(
			createTransaction(
				db,
				{
					accountId: checking.id,
					date: '2026-09-09',
					direction: 'out',
					amount: '10.00'
				},
				NOW
			)
		).rejects.toThrow(AppError);

		// Future date
		await expect(
			createTransaction(
				db,
				{
					accountId: checking.id,
					date: '2026-09-21',
					direction: 'out',
					amount: '10.00'
				},
				NOW
			)
		).rejects.toThrow(AppError);

		// Zero amount
		await expect(
			createTransaction(
				db,
				{
					accountId: checking.id,
					date: '2026-09-15',
					direction: 'out',
					amount: '0'
				},
				NOW
			)
		).rejects.toThrow(AppError);

		// # in tag name fails atomically — no transaction persisted (STO-02)
		await expect(
			createTransaction(
				db,
				{
					accountId: checking.id,
					date: '2026-09-15',
					direction: 'out',
					amount: '15.00',
					newTagNames: ['#BadTag']
				},
				NOW
			)
		).rejects.toThrow(AppError);

		const listed = await listTransactions(db);
		expect(listed.transactions).toHaveLength(1); // only opening balance
		expect(listed.summary.count).toBe(0);
	});

	it('findOrCreateTag returns existing tag on case-insensitive match', async () => {
		const first = await findOrCreateTag(db, 'Vacation', NOW);
		const second = await findOrCreateTag(db, '  vacation  ', NOW);
		expect(first.created).toBe(true);
		expect(second.created).toBe(false);
		expect(second.tag.id).toBe(first.tag.id);
		expect(second.tag.name).toBe('Vacation');
	});

	it('orders transactions deterministically by date DESC, payee ASC, category ASC (nulls last), created_at DESC and paginates consistently', async () => {
		const wallet = await createAccount(
			db,
			{
				name: 'Wallet',
				class: 'cash',
				type: 'wallet',
				openingBalance: '1000.00',
				openingDate: '2026-09-10'
			},
			new Date('2026-09-10T01:00:00Z')
		);
		const catFood = await createCategory(db, 'Food', NOW);
		const catDrinks = await createCategory(db, 'Drinks', NOW);

		// Same date (2026-09-15), mixed payees, same payee with different/null categories, special chars, and null payees
		const zPayee = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '10.00',
				payee: 'Zebra | Cafe',
				categoryId: catFood.id
			},
			new Date('2026-09-15T01:00:00Z')
		);
		const noPayeeUncat = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '20.00'
			},
			new Date('2026-09-15T02:00:00Z')
		);
		const bPayeeUncat = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '25.00',
				payee: 'bakery'
			},
			new Date('2026-09-15T07:00:00Z')
		);
		const bPayeeFoodOld = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '30.00',
				payee: 'bakery',
				categoryId: catFood.id
			},
			new Date('2026-09-15T03:00:00Z')
		);
		const aPayee = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '40.00',
				payee: 'Apple Store'
			},
			new Date('2026-09-15T04:00:00Z')
		);
		const bPayeeFoodNew = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '50.00',
				payee: 'Bakery',
				categoryId: catFood.id
			},
			new Date('2026-09-15T05:00:00Z')
		);
		const bPayeeDrinks = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '55.00',
				payee: 'Bakery',
				categoryId: catDrinks.id
			},
			new Date('2026-09-15T02:30:00Z')
		);
		const noPayeeFood = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-15',
				direction: 'out',
				amount: '60.00',
				categoryId: catFood.id
			},
			new Date('2026-09-15T06:00:00Z')
		);
		const newerDate = await createTransaction(
			db,
			{
				accountId: wallet.id,
				date: '2026-09-16',
				direction: 'out',
				amount: '70.00',
				payee: 'Zzz'
			},
			new Date('2026-09-16T01:00:00Z')
		);

		const all = await listTransactions(db);
		const expectedIds = [
			newerDate.id,
			aPayee.id,
			bPayeeDrinks.id,
			bPayeeFoodNew.id,
			bPayeeFoodOld.id,
			bPayeeUncat.id,
			zPayee.id,
			noPayeeFood.id,
			noPayeeUncat.id,
			// opening balance on 2026-09-10
			all.transactions[all.transactions.length - 1].id
		];
		expect(all.transactions.map((t) => t.id)).toEqual(expectedIds);

		// Paginate with limit=2 and verify exact order and zero duplicates/gaps
		const pagedIds: string[] = [];
		let cursor: string | undefined;
		for (;;) {
			const page = await listTransactions(db, { limit: 2, cursor });
			pagedIds.push(...page.transactions.map((t) => t.id));
			if (!page.hasMore) break;
			cursor = page.nextCursor ?? undefined;
		}
		expect(pagedIds).toEqual(expectedIds);

		await expect(listTransactions(db, { limit: 2, cursor: 'not-a-valid-cursor' })).rejects.toThrow(
			AppError
		);
	});
});
