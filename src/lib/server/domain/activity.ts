export type TransactionKind = 'ordinary' | 'opening_balance' | 'transfer';

export interface ActivitySummary {
	count: number;
	moneyIn: number;
	moneyOut: number;
	net: number;
}

export function isOrdinary(kind: string): boolean {
	return kind === 'ordinary';
}

export function summarize(entries: { amount: number }[]): ActivitySummary {
	let count = 0;
	let moneyIn = 0;
	let moneyOut = 0;
	for (const entry of entries) {
		count += 1;
		if (entry.amount > 0) moneyIn += entry.amount;
		else if (entry.amount < 0) moneyOut -= entry.amount;
	}
	return { count, moneyIn, moneyOut, net: moneyIn - moneyOut };
}
