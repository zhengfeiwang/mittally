export type AccountClass = 'cash' | 'credit';

export type CashAccountType = 'wallet' | 'debit_card' | 'savings' | 'digital_wallet' | 'other';
export type CreditAccountType = 'credit_card' | 'other';
export type AccountType = CashAccountType | CreditAccountType;

export const ACCOUNT_TYPES_BY_CLASS: Record<AccountClass, readonly AccountType[]> = {
	cash: ['debit_card', 'savings', 'wallet', 'digital_wallet', 'other'],
	credit: ['credit_card', 'other']
};

export type TransactionKind = 'ordinary' | 'opening_balance' | 'transfer' | 'adjustment';
export type ClearedState = 'uncleared' | 'cleared' | 'reconciled';
export type MoneyDirection = 'out' | 'in';

export interface ActivitySummary {
	count: number;
	transactionCount: number;
	moneyIn: number;
	moneyOut: number;
	net: number;
}

export interface AccountSummary {
	id: string;
	name: string;
	class: AccountClass;
	type: AccountType;
	archived: boolean;
	balance: number;
	clearedBalance: number;
	openingDate: string | null;
	openingBalance: number;
}

export interface AccountsResponse {
	accounts: AccountSummary[];
	combinedBalance: number;
	includesArchived: boolean;
}

export interface CategorySummary {
	id: string;
	name: string;
	archived: boolean;
	usageCount: number;
	summary: ActivitySummary;
}

export interface PayeeSummary {
	id: string;
	name: string;
	archived: boolean;
	lastCategoryId: string | null;
	lastCategoryName: string | null;
	usageCount: number;
}

export interface TagRef {
	id: string;
	name: string;
	archived: boolean;
}

export interface TagWithSummary extends TagRef {
	usageCount: number;
	summary: ActivitySummary;
}

export interface TransactionLineView {
	id: string;
	position: number;
	amount: number;
	categoryId: string | null;
	categoryName: string | null;
	memo: string | null;
	tags: TagRef[];
}

export interface TransactionView {
	id: string;
	accountId: string;
	accountName: string;
	accountClass: AccountClass;
	date: string;
	amount: number;
	kind: TransactionKind;
	payeeId: string | null;
	payeeName: string | null;
	notes: string | null;
	cleared: ClearedState;
	transferId: string | null;
	counterpartAccountId: string | null;
	counterpartAccountName: string | null;
	version: number;
	lines: TransactionLineView[];
}

export interface TransferView {
	transferId: string;
	date: string;
	amount: number;
	fromAccountId: string;
	fromAccountName: string;
	toAccountId: string;
	toAccountName: string;
	notes: string | null;
	tags: TagRef[];
	version: number;
	fromTransactionId: string;
	toTransactionId: string;
}

export interface TransactionsResponse {
	transactions: TransactionView[];
	summary: ActivitySummary;
}

export interface TagDetailResponse {
	tag: TagRef;
	summary: ActivitySummary;
	transactions: TransactionView[];
}

export interface ApiErrorBody {
	error: {
		code: string;
		message: string;
		fieldErrors?: Record<string, string>;
		current?: unknown;
	};
}
