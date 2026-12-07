import type { CalendarDayType, ScheduleFrequency, WorkingDayRule } from '../../types.ts';

export interface WorkingDayCalendar {
	loadedYears: ReadonlySet<number>;
	days: ReadonlyMap<string, CalendarDayType>;
}

export interface RecurrenceSpec {
	frequency: ScheduleFrequency;
	interval: number;
	anchorDate: string;
	endDate: string | null;
	endAfterCount: number | null;
	workingDayRule: WorkingDayRule;
	nextOccurrence: number;
}

export interface ComputedOccurrence {
	occurrenceIndex: number;
	nominalDate: string;
	effectiveDate: string;
	shifted: boolean;
	missingCalendarYear: boolean;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
	return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function parseParts(date: string): [number, number, number] {
	const [y, m, d] = date.split('-').map(Number);
	return [y, m, d];
}

function formatParts(year: number, month: number, day: number): string {
	return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Add signed calendar days to a YYYY-MM-DD date without timezone shifts. */
export function addDays(date: string, deltaDays: number): string {
	const [y, m, d] = parseParts(date);
	const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
	return formatParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Day of week: 0 = Sunday, 6 = Saturday (UTC calendar date, timezone-independent). */
export function dayOfWeek(date: string): number {
	const [y, m, d] = parseParts(date);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * SCH-02 & SCH-03: Compute nominal date of occurrence `n` (0-indexed) directly from
 * `anchorDate` so shifted occurrences never drift. Monthly/yearly recurrences clamp
 * to the target month's last day (e.g. Jan 31 -> Feb 28 -> Mar 31).
 */
export function nominalOccurrenceDate(
	anchorDate: string,
	frequency: ScheduleFrequency,
	interval: number,
	n: number
): string | null {
	if (!Number.isInteger(n) || n < 0) return null;
	if (frequency === 'once') {
		return n === 0 ? anchorDate : null;
	}
	const step = n * interval;
	if (step === 0) return anchorDate;

	const [y, m, d] = parseParts(anchorDate);
	switch (frequency) {
		case 'daily':
			return addDays(anchorDate, step);
		case 'weekly':
			return addDays(anchorDate, step * 7);
		case 'monthly': {
			const totalMonths = m - 1 + step;
			const targetYear = y + Math.floor(totalMonths / 12);
			const targetMonth = (totalMonths % 12) + 1;
			const clampedDay = Math.min(d, daysInMonth(targetYear, targetMonth));
			return formatParts(targetYear, targetMonth, clampedDay);
		}
		case 'yearly': {
			const targetYear = y + step;
			const clampedDay = Math.min(d, daysInMonth(targetYear, m));
			return formatParts(targetYear, m, clampedDay);
		}
	}
}

/**
 * SCH-04: A working day is Monday–Friday not marked as an official holiday,
 * OR a weekend day officially marked as a makeup workday (调休).
 */
export function isWorkingDay(date: string, calendar: WorkingDayCalendar): boolean {
	const override = calendar.days.get(date);
	if (override === 'holiday') return false;
	if (override === 'workday') return true;
	const dow = dayOfWeek(date);
	return dow >= 1 && dow <= 5;
}

/**
 * SCH-04 & CAL-03: Shift a nominal date to the previous or next working day.
 * When any inspected date falls in a year not present in `calendar.loadedYears`,
 * weekends-only fallback applies and `missingCalendarYear` is returned true.
 */
export function adjustWorkingDay(
	nominalDate: string,
	rule: WorkingDayRule,
	calendar: WorkingDayCalendar
): { date: string; shifted: boolean; missingCalendarYear: boolean } {
	const nominalYear = Number(nominalDate.slice(0, 4));
	let missingCalendarYear = !calendar.loadedYears.has(nominalYear);

	if (rule === 'none') {
		return { date: nominalDate, shifted: false, missingCalendarYear: false };
	}

	const direction = rule === 'previous' ? -1 : 1;
	let current = nominalDate;
	for (let steps = 0; steps < 60; steps++) {
		const yr = Number(current.slice(0, 4));
		if (!calendar.loadedYears.has(yr)) {
			missingCalendarYear = true;
		}
		if (isWorkingDay(current, calendar)) {
			return {
				date: current,
				shifted: current !== nominalDate,
				missingCalendarYear
			};
		}
		current = addDays(current, direction);
	}

	return { date: current, shifted: current !== nominalDate, missingCalendarYear };
}

/**
 * Compute occurrence `n` of a schedule, returning null if past `endAfterCount` or `endDate`.
 */
export function computeOccurrence(
	spec: RecurrenceSpec,
	n: number,
	calendar: WorkingDayCalendar
): ComputedOccurrence | null {
	if (spec.endAfterCount !== null && n >= spec.endAfterCount) return null;
	const nominal = nominalOccurrenceDate(spec.anchorDate, spec.frequency, spec.interval, n);
	if (!nominal) return null;
	if (spec.endDate !== null && nominal > spec.endDate) return null;

	const adjusted = adjustWorkingDay(nominal, spec.workingDayRule, calendar);
	return {
		occurrenceIndex: n,
		nominalDate: nominal,
		effectiveDate: adjusted.date,
		shifted: adjusted.shifted,
		missingCalendarYear: adjusted.missingCalendarYear
	};
}

/**
 * Generate occurrences starting at `spec.nextOccurrence` whose `effectiveDate <= throughDate`.
 * Stops cleanly once `nominalDate` is safely past `throughDate` (plus a 31-day buffer for
 * `previous` working-day shifts across long holidays).
 */
export function generateOccurrencesThrough(
	spec: RecurrenceSpec,
	throughDate: string,
	calendar: WorkingDayCalendar,
	maxCount = 200
): ComputedOccurrence[] {
	const results: ComputedOccurrence[] = [];
	const stopNominalAfter = addDays(throughDate, 31);

	for (let i = 0; i < maxCount; i++) {
		const n = spec.nextOccurrence + i;
		const occ = computeOccurrence(spec, n, calendar);
		if (!occ) break;
		if (occ.effectiveDate <= throughDate) {
			results.push(occ);
		} else if (occ.nominalDate > stopNominalAfter) {
			break;
		}
	}

	return results;
}
