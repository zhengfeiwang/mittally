import { describe, expect, it } from 'vitest';
import { isFutureDate, isValidDate, monthBounds, todayShanghai } from '$lib/server/domain/dates';

describe('isValidDate', () => {
	it.each(['2026-08-15', '2024-02-29', '2000-02-29', '2026-01-01', '2026-12-31'])(
		'accepts %s',
		(date) => {
			expect(isValidDate(date)).toBe(true);
		}
	);

	it.each([
		'2026-02-29',
		'1900-02-29',
		'2026-02-30',
		'2026-04-31',
		'2026-13-01',
		'2026-00-10',
		'2026-08-00',
		'2026-08-32',
		'2026-8-5',
		'26-08-15',
		'2026/08/15',
		'not-a-date',
		''
	])('rejects %s', (date) => {
		expect(isValidDate(date)).toBe(false);
	});
});

describe('todayShanghai', () => {
	it('returns a valid YYYY-MM-DD date', () => {
		const today = todayShanghai();
		expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(isValidDate(today)).toBe(true);
	});

	it('maps fixed UTC instants to the Shanghai calendar date regardless of host timezone', () => {
		expect(todayShanghai(new Date('2026-08-31T15:59:59Z'))).toBe('2026-08-31');
		expect(todayShanghai(new Date('2026-08-31T16:00:00Z'))).toBe('2026-09-01');
		expect(todayShanghai(new Date('2026-01-01T15:59:59Z'))).toBe('2026-01-01');
		expect(todayShanghai(new Date('2026-01-01T16:00:00Z'))).toBe('2026-01-02');
	});
});

describe('isFutureDate', () => {
	const now = new Date('2026-09-21T02:00:00Z'); // 2026-09-21 10:00 in Shanghai

	it('rejects dates after today in Shanghai', () => {
		expect(isFutureDate('2026-09-22', now)).toBe(true);
	});

	it('accepts today and past dates', () => {
		expect(isFutureDate('2026-09-21', now)).toBe(false);
		expect(isFutureDate('2026-08-15', now)).toBe(false);
	});
});

describe('monthBounds', () => {
	it('returns inclusive start and end dates', () => {
		expect(monthBounds('2026-08')).toEqual({ start: '2026-08-01', end: '2026-08-31' });
		expect(monthBounds('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
		expect(monthBounds('2024-02')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
		expect(monthBounds('2026-09')).toEqual({ start: '2026-09-01', end: '2026-09-30' });
	});

	it.each(['2026-13', '2026-00', '2026-8', '2026', 'not-a-month', ''])('rejects %s', (month) => {
		expect(() => monthBounds(month)).toThrow(RangeError);
	});
});
