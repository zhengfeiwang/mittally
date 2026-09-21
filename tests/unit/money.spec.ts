import { describe, expect, it } from 'vitest';
import { formatFen, parseFen } from '$lib/server/domain/money';

describe('parseFen', () => {
	it.each([
		['12.34', 1234],
		['-0.01', -1],
		['0', 0],
		['0.00', 0],
		['-0.00', 0],
		['+7', 700],
		['7', 700],
		['5.5', 550],
		['1234567.89', 123456789],
		['00012.34', 1234],
		['90071992547409.91', Number.MAX_SAFE_INTEGER],
		['-90071992547409.91', -Number.MAX_SAFE_INTEGER]
	])('parses %s as %i fen', (input, fen) => {
		const result = parseFen(input);
		expect(result).toEqual({ ok: true, fen });
	});

	it.each([
		'',
		'abc',
		'1,234.56',
		'12.345',
		'12.',
		'.5',
		' 12',
		'12 ',
		'--1',
		'1.2.3',
		'1e3',
		'90071992547409.92',
		'9999999999999999',
		'-9999999999999999'
	])('rejects %s', (input) => {
		const result = parseFen(input);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toBeTruthy();
	});
});

describe('formatFen', () => {
	it.each([
		[123456, '1,234.56'],
		[-8000, '-80.00'],
		[0, '0.00'],
		[5, '0.05'],
		[-1, '-0.01'],
		[52000, '520.00'],
		[100000, '1,000.00'],
		[Number.MAX_SAFE_INTEGER, '90,071,992,547,409.91'],
		[-Number.MAX_SAFE_INTEGER, '-90,071,992,547,409.91']
	])('formats %i fen as %s', (fen, expected) => {
		expect(formatFen(fen)).toBe(expected);
	});

	it('rejects non-integers and unsafe integers', () => {
		expect(() => formatFen(1.5)).toThrow(RangeError);
		expect(() => formatFen(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
		expect(() => formatFen(NaN)).toThrow(RangeError);
	});

	it.each([0, 1, -1, 999, -123456, 123456789, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER])(
		'round-trips %i',
		(fen) => {
			const result = parseFen(formatFen(fen).replace(/,/g, ''));
			expect(result).toEqual({ ok: true, fen });
		}
	);
});
