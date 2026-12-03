import type { AccountClass, AccountType, TransactionKind } from '../types.ts';

export const en = {
	app: {
		name: 'Mittally',
		currency: 'CNY',
		tagline: 'Personal transaction & tag tracker'
	},
	nav: {
		register: 'Register',
		accounts: 'Accounts',
		tags: 'Tags'
	},
	common: {
		save: 'Save',
		saving: 'Saving…',
		cancel: 'Cancel',
		reset: 'Reset filters',
		apply: 'Apply',
		loading: 'Loading…',
		none: '—',
		archived: 'Archived',
		allAccounts: 'All accounts',
		allDates: 'All dates',
		fromDate: 'From',
		toDate: 'To',
		account: 'Account',
		date: 'Date',
		amount: 'Amount (CNY)',
		payee: 'Payee',
		notes: 'Notes',
		tags: 'Tags',
		direction: 'Direction',
		moneyOut: 'Money out',
		moneyIn: 'Money in',
		signedNet: 'Signed net',
		lines: 'Lines',
		transactions: 'Transactions',
		owedPrefix: 'Owed',
		genericError: 'Something went wrong. Please try again.'
	},
	accountClasses: {
		cash: 'Cash',
		credit: 'Credit'
	} satisfies Record<AccountClass, string>,
	accountClassDescriptions: {
		cash: 'Direct envelope — real money you hold',
		credit: 'Deferred payment pool — spend now, pay later'
	} satisfies Record<AccountClass, string>,
	accountTypes: {
		debit_card: 'Debit card',
		savings: 'Savings',
		wallet: 'Wallet',
		digital_wallet: 'Digital wallet',
		credit_card: 'Credit card',
		other: 'Other'
	} satisfies Record<AccountType, string>,
	transactionKinds: {
		ordinary: 'Ordinary',
		opening_balance: 'Opening balance',
		transfer: 'Transfer',
		adjustment: 'Reconciliation adjustment'
	} satisfies Record<TransactionKind, string>,
	accounts: {
		title: 'Accounts',
		combinedBalance: 'Combined tracked balance',
		combinedScopeNote: 'Includes all tracked accounts (active and archived).',
		createTitle: 'Add account',
		nameLabel: 'Account name',
		namePlaceholder: 'e.g. Debit Card, Alipay, Visa',
		classLabel: 'Account class',
		typeLabel: 'Account type',
		openingDateLabel: 'Opening date',
		openingBalanceLabel: 'Opening balance (CNY)',
		openingBalanceHint: 'Use a negative amount for money owed on a credit card.',
		createButton: 'Create account',
		empty: 'No accounts yet. Create your first account to start recording transactions.',
		noGroupAccounts: 'No accounts in this group yet.',
		createdNotice: 'Account created.'
	},
	register: {
		title: 'Register',
		newEntryTitle: 'Record transaction',
		noAccountsPrompt: 'Create an account before recording transactions.',
		goToAccounts: 'Go to Accounts',
		selectAccount: 'Select an account',
		payeePlaceholder: 'e.g. Supermarket, Hotel',
		notesPlaceholder: 'Optional notes (hashtags here are plain text, not tags)',
		amountPlaceholder: '0.00',
		tagsLabel: 'Tags',
		tagInputPlaceholder: 'Type a tag name and press Enter or click Add',
		addTagButton: 'Add tag',
		selectExistingTagHint: (name: string) => `Will select existing tag "${name}"`,
		saveButton: 'Record transaction',
		savedNotice: 'Transaction recorded.',
		activityHeading: 'Ordinary activity',
		activityExclusionNote: 'Excludes opening balances, transfers, and reconciliation adjustments.',
		empty: 'No transactions yet.'
	},
	tags: {
		title: 'Tags',
		createTitle: 'Create tag',
		nameLabel: 'Tag name',
		namePlaceholder: 'e.g. Trip2026, Reimbursable',
		createButton: 'Create tag',
		empty: 'No tags yet. Create one here or inline while recording a transaction.',
		detailScopePrefix: 'Scope:',
		backToTags: 'All tags',
		noMatchingTransactions: 'No transactions match this tag and filter.',
		activityExclusionNote:
			'Totals include ordinary activity only (transfers and openings excluded).'
	}
} as const;
