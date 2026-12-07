import { describe, expect, it } from 'vitest';
import {
	adjustWorkingDay,
	isWorkingDay,
	nominalOccurrenceDate,
	type WorkingDayCalendar
} from '$lib/server/domain/schedule';

// Synthetic test calendar per PRD §10 check 24 (test data only, not official State Council data)
const SYNTHETIC_2026: WorkingDayCalendar = {
	loadedYears: new Set([2026]),
	days: new Map([
		['2026-10-01', 'holiday'],
		['2026-10-02', 'holiday'],
		['2026-10-03', 'holiday'],
		['2026-10-04', 'holiday'],
		['2026-10-05', 'holiday'],
		['2026-10-06', 'holiday'],
		['2026-10-07', 'holiday'],
		['2026-10-10', 'workday'] // Saturday makeup workday (调休)
	])
};

describe('nominalOccurrenceDate (SCH-02 & SCH-03)', () => {
	it('computes once, daily, weekly, monthly, and yearly without drift', () => {
		expect(nominalOccurrenceDate('2026-08-01', 'once', 1, 0)).toBe('2026-08-01');
		expect(nominalOccurrenceDate('2026-08-01', 'once', 1, 1)).toBeNull();
		expect(nominalOccurrenceDate('2026-08-01', 'daily', 3, 2)).toBe('2026-08-07');
		expect(nominalOccurrenceDate('2026-08-01', 'weekly', 2, 1)).toBe('2026-08-15');
		expect(nominalOccurrenceDate('2026-01-15', 'yearly', 1, 2)).toBe('2028-01-15');
	});

	it('clamps month-end dates without drifting (2027-01-31 -> 02-28 -> 03-31, leap 2028-02-29)', () => {
		expect(nominalOccurrenceDate('2027-01-31', 'monthly', 1, 0)).toBe('2027-01-31');
		expect(nominalOccurrenceDate('2027-01-31', 'monthly', 1, 1)).toBe('2027-02-28');
		expect(nominalOccurrenceDate('2027-01-31', 'monthly', 1, 2)).toBe('2027-03-31');
		expect(nominalOccurrenceDate('2027-01-31', 'monthly', 1, 3)).toBe('2027-04-30');
		// Leap year Feb 29
		expect(nominalOccurrenceDate('2028-01-31', 'monthly', 1, 1)).toBe('2028-02-29');
		expect(nominalOccurrenceDate('2028-02-29', 'yearly', 1, 1)).toBe('2029-02-28');
	});
});

describe('working-day rules (SCH-04 & CAL-03)', () => {
	it('respects weekdays, weekends, official holidays, and 调休 makeup workdays', () => {
		expect(isWorkingDay('2026-08-14', SYNTHETIC_2026)).toBe(true); // Friday
		expect(isWorkingDay('2026-08-15', SYNTHETIC_2026)).toBe(false); // Saturday
		expect(isWorkingDay('2026-10-01', SYNTHETIC_2026)).toBe(false); // Holiday (Thu)
		expect(isWorkingDay('2026-10-08', SYNTHETIC_2026)).toBe(true); // Thu after holiday
		expect(isWorkingDay('2026-10-10', SYNTHETIC_2026)).toBe(true); // Makeup workday (Sat)
	});

	it('shifts across National Day holidays with next rule and shifts Saturday to Friday with previous rule', () => {
		expect(adjustWorkingDay('2026-10-01', 'next', SYNTHETIC_2026)).toEqual({
			date: '2026-10-08',
			shifted: true,
			missingCalendarYear: false
		});
		expect(adjustWorkingDay('2026-08-15', 'previous', SYNTHETIC_2026)).toEqual({
			date: '2026-08-14',
			shifted: true,
			missingCalendarYear: false
		});
		// Makeup workday 2026-10-10 stays put
		expect(adjustWorkingDay('2026-10-10', 'next', SYNTHETIC_2026)).toEqual({
			date: '2026-10-10',
			shifted: false,
			missingCalendarYear: false
		});
	});

	it('falls back to weekends-only and flags missingCalendarYear when a year is not loaded', () => {
		// 2027-01-02 is Saturday; 2027 is not in SYNTHETIC_2026.loadedYears
		expect(adjustWorkingDay('2027-01-02', 'next', SYNTHETIC_2026)).toEqual({
			date: '2027-01-04',
			shifted: true,
			missingCalendarYear: true
		});
		// rule='none' does not warn
		expect(adjustWorkingDay('2027-01-02', 'none', SYNTHETIC_2026)).toEqual({
			date: '2027-01-02',
			shifted: false,
			missingCalendarYear: false
		});
	});
});
