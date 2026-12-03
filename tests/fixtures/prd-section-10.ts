// PRD §10 acceptance fixtures, encoded once and reused by seed and tests.
// Amounts are integer fen (CNY 12.34 = 1234).

export type FixtureKind = 'ordinary' | 'opening_balance' | 'transfer' | 'adjustment';
export type AccountClass = 'cash' | 'credit';
export type AccountType =
	'wallet' | 'debit_card' | 'savings' | 'digital_wallet' | 'credit_card' | 'other';
export type ClearedState = 'uncleared' | 'cleared' | 'reconciled';

export interface FixtureAccount {
	name: string;
	class: AccountClass;
	type: AccountType;
}

export interface FixtureLine {
	amount: number;
	category?: string;
	tags: string[];
}

export interface FixtureEntry {
	/** Stable fixture label, e.g. "B1". Not persisted. */
	ref: string;
	/** Display text: the payee name for ordinary entries, a description otherwise. */
	payee: string;
	account: string;
	date: string;
	amount: number;
	kind: FixtureKind;
	lines: FixtureLine[];
	transferId?: string;
	cleared?: ClearedState;
}

/** Single-line helper: the v1 fixture has no splits. */
function single(amount: number, tags: string[] = [], category?: string): FixtureLine[] {
	return [{ amount, tags, ...(category ? { category } : {}) }];
}

// ---------------------------------------------------------------------------
// Fixture A — v1 baseline (PRD §10, unchanged numbers)
// ---------------------------------------------------------------------------

export const FIXTURE_ACCOUNTS: FixtureAccount[] = [
	{ name: 'Checking', class: 'cash', type: 'debit_card' },
	{ name: 'Savings', class: 'cash', type: 'savings' }
];

export const FIXTURE_ENTRIES: FixtureEntry[] = [
	{
		ref: 'A0a',
		payee: 'Opening balance',
		account: 'Checking',
		date: '2026-08-01',
		amount: 100_000,
		kind: 'opening_balance',
		lines: single(100_000),
		cleared: 'reconciled'
	},
	{
		ref: 'A0b',
		payee: 'Opening balance',
		account: 'Savings',
		date: '2026-08-01',
		amount: 20_000,
		kind: 'opening_balance',
		lines: single(20_000),
		cleared: 'reconciled'
	},
	{
		ref: 'A1',
		payee: 'Salary',
		account: 'Checking',
		date: '2026-08-05',
		amount: 50_000,
		kind: 'ordinary',
		lines: single(50_000)
	},
	{
		ref: 'A2',
		payee: 'Hotel',
		account: 'Checking',
		date: '2026-08-10',
		amount: -12_000,
		kind: 'ordinary',
		lines: single(-12_000, ['Trip2026'])
	},
	{
		ref: 'A3',
		payee: 'Meal',
		account: 'Checking',
		date: '2026-08-12',
		amount: -3_000,
		kind: 'ordinary',
		lines: single(-3_000, ['Trip2026', 'Reimbursable'])
	},
	{
		ref: 'A4',
		payee: 'Hotel refund',
		account: 'Checking',
		date: '2026-08-14',
		amount: 2_000,
		kind: 'ordinary',
		lines: single(2_000, ['Trip2026'])
	},
	{
		ref: 'A5',
		payee: 'Office supplies',
		account: 'Checking',
		date: '2026-08-16',
		amount: -4_000,
		kind: 'ordinary',
		lines: single(-4_000, ['Reimbursable'])
	},
	{
		ref: 'A6a',
		payee: 'Transfer out',
		account: 'Checking',
		date: '2026-08-18',
		amount: -20_000,
		kind: 'transfer',
		lines: single(-20_000, ['Trip2026']),
		transferId: 'fixture-a-transfer-1'
	},
	{
		ref: 'A6b',
		payee: 'Transfer in',
		account: 'Savings',
		date: '2026-08-18',
		amount: 20_000,
		kind: 'transfer',
		lines: single(20_000, ['Trip2026']),
		transferId: 'fixture-a-transfer-1'
	}
];

export const EXPECTED_BALANCES = {
	checking: 113_000,
	savings: 40_000,
	combined: 153_000
} as const;

// Fixture A has no splits, so lines === transactions.
export const EXPECTED_SUMMARIES = {
	allOrdinary: { count: 5, transactionCount: 5, moneyIn: 52_000, moneyOut: 19_000, net: 33_000 },
	trip2026: { count: 3, transactionCount: 3, moneyIn: 2_000, moneyOut: 15_000, net: -13_000 },
	reimbursable: { count: 2, transactionCount: 2, moneyIn: 0, moneyOut: 7_000, net: -7_000 },
	anyTrip2026Reimbursable: {
		count: 4,
		transactionCount: 4,
		moneyIn: 2_000,
		moneyOut: 19_000,
		net: -17_000
	},
	allTrip2026Reimbursable: {
		count: 1,
		transactionCount: 1,
		moneyIn: 0,
		moneyOut: 3_000,
		net: -3_000
	},
	trip2026SavingsOnly: { count: 0, transactionCount: 0, moneyIn: 0, moneyOut: 0, net: 0 }
} as const;

// ---------------------------------------------------------------------------
// Fixture B — v2: credit class, splits, per-line tags, reconciliation adjustment
// ---------------------------------------------------------------------------

export const FIXTURE_B_ACCOUNTS: FixtureAccount[] = [
	{ name: 'Debit Card', class: 'cash', type: 'debit_card' },
	{ name: 'Credit Card', class: 'credit', type: 'credit_card' }
];

export const FIXTURE_B_ENTRIES: FixtureEntry[] = [
	{
		ref: 'B0',
		payee: 'Opening balance',
		account: 'Debit Card',
		date: '2026-09-01',
		amount: 200_000,
		kind: 'opening_balance',
		lines: single(200_000),
		cleared: 'reconciled'
	},
	{
		ref: 'B1',
		payee: 'Supermarket',
		account: 'Credit Card',
		date: '2026-09-03',
		amount: -30_000,
		kind: 'ordinary',
		lines: [
			{ amount: -20_000, category: 'Groceries', tags: [] },
			{ amount: -10_000, category: 'Household', tags: ['Moving'] }
		]
	},
	{
		ref: 'B2',
		payee: 'Movers',
		account: 'Debit Card',
		date: '2026-09-05',
		amount: -50_000,
		kind: 'ordinary',
		lines: single(-50_000, ['Moving'], 'Household'),
		cleared: 'reconciled'
	},
	{
		ref: 'B3',
		payee: 'Supermarket',
		account: 'Credit Card',
		date: '2026-09-08',
		amount: 5_000,
		kind: 'ordinary',
		lines: single(5_000, ['Moving'], 'Household')
	},
	{
		ref: 'B4a',
		payee: 'Card payment',
		account: 'Debit Card',
		date: '2026-09-20',
		amount: -25_000,
		kind: 'transfer',
		lines: single(-25_000),
		transferId: 'fixture-b-transfer-1',
		cleared: 'reconciled'
	},
	{
		ref: 'B4b',
		payee: 'Card payment',
		account: 'Credit Card',
		date: '2026-09-20',
		amount: 25_000,
		kind: 'transfer',
		lines: single(25_000),
		transferId: 'fixture-b-transfer-1'
	},
	{
		ref: 'B5',
		payee: 'Restaurant',
		account: 'Credit Card',
		date: '2026-09-21',
		amount: -12_000,
		kind: 'ordinary',
		lines: [
			{ amount: -8_000, category: 'Dining', tags: ['Moving', 'Reimbursable'] },
			{ amount: -4_000, category: 'Dining', tags: ['Moving'] }
		]
	},
	{
		ref: 'B6',
		payee: 'Reconciliation adjustment',
		account: 'Debit Card',
		date: '2026-09-30',
		amount: -1_000,
		kind: 'adjustment',
		lines: single(-1_000),
		cleared: 'reconciled'
	}
];

export const EXPECTED_B_RECONCILIATION = {
	account: 'Debit Card',
	date: '2026-09-30',
	clearedBalanceBefore: 125_000,
	confirmedBalance: 124_000,
	adjustment: -1_000
} as const;

export const EXPECTED_B_BALANCES = {
	debitCard: 124_000,
	creditCard: -12_000,
	combined: 112_000,
	adjustments: -1_000
} as const;

export const EXPECTED_B_SUMMARIES = {
	allOrdinary: { count: 6, transactionCount: 4, moneyIn: 5_000, moneyOut: 92_000, net: -87_000 },
	moving: { count: 5, transactionCount: 4, moneyIn: 5_000, moneyOut: 72_000, net: -67_000 },
	reimbursable: { count: 1, transactionCount: 1, moneyIn: 0, moneyOut: 8_000, net: -8_000 },
	anyMovingReimbursable: {
		count: 5,
		transactionCount: 4,
		moneyIn: 5_000,
		moneyOut: 72_000,
		net: -67_000
	},
	allMovingReimbursable: {
		count: 1,
		transactionCount: 1,
		moneyIn: 0,
		moneyOut: 8_000,
		net: -8_000
	},
	movingCreditCardOnly: {
		count: 4,
		transactionCount: 3,
		moneyIn: 5_000,
		moneyOut: 22_000,
		net: -17_000
	},
	categoryGroceries: { count: 1, transactionCount: 1, moneyIn: 0, moneyOut: 20_000, net: -20_000 },
	categoryHousehold: {
		count: 3,
		transactionCount: 3,
		moneyIn: 5_000,
		moneyOut: 60_000,
		net: -55_000
	},
	categoryDining: { count: 2, transactionCount: 1, moneyIn: 0, moneyOut: 12_000, net: -12_000 }
} as const;
