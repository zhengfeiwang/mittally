export type TransactionKind = 'ordinary' | 'opening_balance' | 'transfer' | 'adjustment';

export interface ActivitySummary {
	/** Number of matching lines (PRD v2 §6.2). */
	count: number;
	/** Number of distinct parent transactions of the matching lines. */
	transactionCount: number;
	moneyIn: number;
	moneyOut: number;
	net: number;
}

/** A line selected for an activity summary, identified by its parent transaction. */
export interface ActivityLine {
	amount: number;
	transactionId: string;
}

/**
 * Only lines of ordinary transactions contribute to activity. Opening balances,
 * transfers, and reconciliation adjustments are excluded (PRD §6.2, REC-05).
 */
export function isOrdinary(kind: string): boolean {
	return kind === 'ordinary';
}

/**
 * Summarize a unique set of matching lines. Callers must pass each line once;
 * deduplication is by line identity, never by amount (PRD §6.4).
 */
export function summarize(lines: ActivityLine[]): ActivitySummary {
	let moneyIn = 0;
	let moneyOut = 0;
	const transactions = new Set<string>();
	for (const line of lines) {
		transactions.add(line.transactionId);
		if (line.amount > 0) moneyIn += line.amount;
		else if (line.amount < 0) moneyOut -= line.amount;
	}
	return {
		count: lines.length,
		transactionCount: transactions.size,
		moneyIn,
		moneyOut,
		net: moneyIn - moneyOut
	};
}
