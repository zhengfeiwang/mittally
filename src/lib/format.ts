import type { AccountClass } from './types.ts';
import { en } from './strings/en.ts';

export function formatCny(fen: number): string {
	const sign = fen < 0 ? '-' : '';
	const digits = String(Math.abs(fen));
	const yuan = digits.slice(0, -2) || '0';
	const cents = digits.slice(-2).padStart(2, '0');
	return `${sign}¥${yuan.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}

export function formatSignedCny(fen: number): string {
	if (fen > 0) return `+${formatCny(fen)}`;
	return formatCny(fen);
}

/**
 * Formats an account balance. Negative credit-class balances display as "Owed ¥X" (ACC-03).
 */
export function formatAccountBalance(fen: number, accountClass: AccountClass): string {
	if (accountClass === 'credit' && fen < 0) {
		return `${en.common.owedPrefix} ${formatCny(Math.abs(fen))}`;
	}
	return formatCny(fen);
}
