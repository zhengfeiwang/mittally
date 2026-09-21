export type FixtureAccountName = 'Checking' | 'Savings';
export type FixtureKind = 'ordinary' | 'opening_balance' | 'transfer';

export interface FixtureAccount {
	name: FixtureAccountName;
	type: 'bank';
}

export interface FixtureEntry {
	payee: string;
	account: FixtureAccountName;
	date: string;
	amount: number;
	kind: FixtureKind;
	tags: string[];
	transferId?: string;
}

export const FIXTURE_ACCOUNTS: FixtureAccount[] = [
	{ name: 'Checking', type: 'bank' },
	{ name: 'Savings', type: 'bank' }
];

export const FIXTURE_ENTRIES: FixtureEntry[] = [
	{
		payee: 'Opening balance',
		account: 'Checking',
		date: '2026-08-01',
		amount: 100_000,
		kind: 'opening_balance',
		tags: []
	},
	{
		payee: 'Opening balance',
		account: 'Savings',
		date: '2026-08-01',
		amount: 20_000,
		kind: 'opening_balance',
		tags: []
	},
	{
		payee: 'Salary',
		account: 'Checking',
		date: '2026-08-05',
		amount: 50_000,
		kind: 'ordinary',
		tags: []
	},
	{
		payee: 'Hotel',
		account: 'Checking',
		date: '2026-08-10',
		amount: -12_000,
		kind: 'ordinary',
		tags: ['Trip2026']
	},
	{
		payee: 'Meal',
		account: 'Checking',
		date: '2026-08-12',
		amount: -3_000,
		kind: 'ordinary',
		tags: ['Trip2026', 'Reimbursable']
	},
	{
		payee: 'Hotel refund',
		account: 'Checking',
		date: '2026-08-14',
		amount: 2_000,
		kind: 'ordinary',
		tags: ['Trip2026']
	},
	{
		payee: 'Office supplies',
		account: 'Checking',
		date: '2026-08-16',
		amount: -4_000,
		kind: 'ordinary',
		tags: ['Reimbursable']
	},
	{
		payee: 'Transfer out',
		account: 'Checking',
		date: '2026-08-18',
		amount: -20_000,
		kind: 'transfer',
		tags: ['Trip2026'],
		transferId: 'fixture-transfer-1'
	},
	{
		payee: 'Transfer in',
		account: 'Savings',
		date: '2026-08-18',
		amount: 20_000,
		kind: 'transfer',
		tags: ['Trip2026'],
		transferId: 'fixture-transfer-1'
	}
];

export const EXPECTED_BALANCES = {
	checking: 113_000,
	savings: 40_000,
	combined: 153_000
} as const;

export const EXPECTED_SUMMARIES = {
	allOrdinary: { count: 5, moneyIn: 52_000, moneyOut: 19_000, net: 33_000 },
	trip2026: { count: 3, moneyIn: 2_000, moneyOut: 15_000, net: -13_000 },
	reimbursable: { count: 2, moneyIn: 0, moneyOut: 7_000, net: -7_000 },
	anyTrip2026Reimbursable: { count: 4, moneyIn: 2_000, moneyOut: 19_000, net: -17_000 },
	allTrip2026Reimbursable: { count: 1, moneyIn: 0, moneyOut: 3_000, net: -3_000 },
	trip2026SavingsOnly: { count: 0, moneyIn: 0, moneyOut: 0, net: 0 }
} as const;
