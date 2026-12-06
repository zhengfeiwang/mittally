import type { AccountClass } from './types.ts';
import { en } from './strings/en.ts';

const MONEY_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/;

/** Client-safe decimal parser returning integer fen (or null if invalid). No floats. */
export function parseFenInput(input: string): number | null {
	const match = MONEY_PATTERN.exec(input.trim());
	if (!match) return null;
	const [, sign, yuan, decimals = ''] = match;
	const digits = (yuan + (decimals + '00').slice(0, 2)).replace(/^0+(?=\d)/, '');
	const fen = Number(digits);
	if (!Number.isSafeInteger(fen)) return null;
	return sign === '-' && fen !== 0 ? -fen : fen;
}

export function fenToDecimalString(fen: number): string {
	const sign = fen < 0 ? '-' : '';
	const digits = String(Math.abs(fen));
	const yuan = digits.slice(0, -2) || '0';
	const cents = digits.slice(-2).padStart(2, '0');
	return `${sign}${yuan}.${cents}`;
}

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
 * Formats an account balance. Negative credit-class balances display as "Owed ¥X" / "待还 ¥X" (ACC-03).
 */
export function formatAccountBalance(
	fen: number,
	accountClass: AccountClass,
	owedPrefix: string = en.common.owedPrefix
): string {
	if (accountClass === 'credit' && fen < 0) {
		return `${owedPrefix} ${formatCny(Math.abs(fen))}`;
	}
	return formatCny(fen);
}
