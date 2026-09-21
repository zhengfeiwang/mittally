export type ParseFenResult = { ok: true; fen: number } | { ok: false; error: string };

const MAX_SAFE_DIGITS = String(Number.MAX_SAFE_INTEGER);
const MONEY_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/;

export function parseFen(input: string): ParseFenResult {
	const match = MONEY_PATTERN.exec(input);
	if (!match) {
		return { ok: false, error: 'invalid amount: expected digits with up to 2 decimals' };
	}
	const [, sign, yuan, decimals = ''] = match;
	const digits = (yuan + (decimals + '00').slice(0, 2)).replace(/^0+(?=\d)/, '');
	if (
		digits.length > MAX_SAFE_DIGITS.length ||
		(digits.length === MAX_SAFE_DIGITS.length && digits > MAX_SAFE_DIGITS)
	) {
		return { ok: false, error: 'amount out of range' };
	}
	const fen = Number(digits);
	return { ok: true, fen: sign === '-' && fen !== 0 ? -fen : fen };
}

export function formatFen(fen: number): string {
	if (!Number.isSafeInteger(fen)) {
		throw new RangeError(`cannot format unsafe integer: ${fen}`);
	}
	const sign = fen < 0 ? '-' : '';
	const digits = String(Math.abs(fen));
	const yuan = digits.slice(0, -2) || '0';
	const cents = digits.slice(-2).padStart(2, '0');
	return `${sign}${yuan.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}
