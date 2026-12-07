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
	notes: string | null;
	archived: boolean;
	balance: number;
	clearedBalance: number;
	openingDate: string | null;
	openingBalance: number;
	createdDate: string;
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
	accountType: AccountType;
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
	counterpartAccountType: AccountType | null;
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
	totalCount: number;
	nextCursor: string | null;
	hasMore: boolean;
}

export interface TagDetailResponse {
	tag: TagRef;
	summary: ActivitySummary;
	transactions: TransactionView[];
}

export interface ReconciliationRecord {
	id: string;
	accountId: string;
	date: string;
	confirmedBalance: number;
	adjustmentTransactionId: string | null;
	adjustmentAmount: number | null;
	createdAt: string;
}

export interface ReconcilePreview {
	account: AccountSummary;
	clearedBalance: number;
	unclearedCount: number;
	clearedCount: number;
	lastReconciliation: ReconciliationRecord | null;
}

export interface ReconcileResult {
	reconciliation: ReconciliationRecord;
	reconciledCount: number;
	adjustment: TransactionView | null;
	account: AccountSummary;
}

export interface OverviewReport {
	accounts: AccountSummary[];
	combinedBalance: number;
	includesArchived: boolean;
	activity: ActivitySummary;
	adjustmentsTotal: number;
	adjustmentsCount: number;
	dateFrom: string | null;
	dateTo: string | null;
}

export interface MonthlyReportRow {
	month: string;
	summary: ActivitySummary;
}

export interface MonthlyReport {
	rows: MonthlyReportRow[];
	total: ActivitySummary;
}

export interface CategoryReportRow {
	categoryId: string | null;
	categoryName: string;
	archived: boolean;
	summary: ActivitySummary;
}

export interface CategoryReport {
	rows: CategoryReportRow[];
	total: ActivitySummary;
}

export interface TagReportRow {
	tagId: string;
	tagName: string;
	archived: boolean;
	summary: ActivitySummary;
}

export interface TagReport {
	rows: TagReportRow[];
	combinedSummary: ActivitySummary;
	selectedTagIds: string[];
	tagMode: 'any' | 'all';
}

export type ScheduleKind = 'ordinary' | 'transfer';
export type ScheduleFrequency = 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type WorkingDayRule = 'none' | 'previous' | 'next';
export type CalendarDayType = 'holiday' | 'workday';
export type CalendarSource = 'bundled' | 'owner';

export interface CalendarYearSummary {
	year: number;
	source: CalendarSource;
	note: string | null;
	dayCount: number;
	updatedAt: string;
}

export interface CalendarDayRecord {
	date: string;
	dayType: CalendarDayType;
	name: string | null;
	source: CalendarSource;
	updatedAt: string;
}

export interface CalendarStateResponse {
	years: CalendarYearSummary[];
	days: CalendarDayRecord[];
}

export interface ScheduleLineView {
	id: string;
	position: number;
	amount: number;
	categoryId: string | null;
	categoryName: string | null;
	memo: string | null;
	tags: TagRef[];
}

export interface ScheduleOccurrence {
	scheduleId: string;
	scheduleKind: ScheduleKind;
	accountId: string;
	accountName: string;
	toAccountId: string | null;
	toAccountName: string | null;
	payeeName: string | null;
	amount: number;
	notes: string | null;
	occurrenceIndex: number;
	nominalDate: string;
	effectiveDate: string;
	shifted: boolean;
	missingCalendarYear: boolean;
	lines: ScheduleLineView[];
}

export interface ScheduleView {
	id: string;
	kind: ScheduleKind;
	accountId: string;
	accountName: string;
	toAccountId: string | null;
	toAccountName: string | null;
	payeeId: string | null;
	payeeName: string | null;
	amount: number;
	notes: string | null;
	frequency: ScheduleFrequency;
	interval: number;
	anchorDate: string;
	endDate: string | null;
	endAfterCount: number | null;
	workingDayRule: WorkingDayRule;
	nextOccurrence: number;
	active: boolean;
	version: number;
	lines: ScheduleLineView[];
	nextPreview: {
		nominalDate: string;
		effectiveDate: string;
		shifted: boolean;
		missingCalendarYear: boolean;
	} | null;
}

export interface ApiErrorBody {
	error: {
		code: string;
		message: string;
		fieldErrors?: Record<string, string>;
		current?: unknown;
	};
}
