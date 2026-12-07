import type {
	CalendarDayRecord,
	CalendarDayType,
	CalendarSource,
	CalendarStateResponse,
	CalendarYearSummary
} from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { isValidDate } from '../domain/dates.ts';
import type { WorkingDayCalendar } from '../domain/schedule.ts';
import { AppError } from './errors.ts';

export interface CalendarDayInput {
	date: string;
	dayType: CalendarDayType;
	name?: string | null;
	source?: CalendarSource;
}

export interface UpsertCalendarYearInput {
	source?: CalendarSource;
	note?: string | null;
	days?: CalendarDayInput[];
}

export async function loadWorkingDayCalendar(db: DbClient): Promise<WorkingDayCalendar> {
	const yearRows = await db.query<{ year: number }>('SELECT year FROM calendar_years');
	const dayRows = await db.query<{ date: string; day_type: CalendarDayType }>(
		'SELECT date, day_type FROM calendar_days'
	);

	const loadedYears = new Set<number>(yearRows.map((r) => r.year));
	const days = new Map<string, CalendarDayType>();
	for (const row of dayRows) {
		days.set(row.date, row.day_type);
	}
	return { loadedYears, days };
}

export async function getCalendarState(db: DbClient): Promise<CalendarStateResponse> {
	const yearRows = await db.query<{
		year: number;
		source: CalendarSource;
		note: string | null;
		updated_at: string;
		day_count: number;
	}>(
		`SELECT
			cy.year,
			cy.source,
			cy.note,
			cy.updated_at,
			(SELECT COUNT(*) FROM calendar_days cd WHERE SUBSTR(cd.date, 1, 4) = CAST(cy.year AS TEXT)) AS day_count
		 FROM calendar_years cy
		 ORDER BY cy.year DESC`
	);

	const dayRows = await db.query<{
		date: string;
		day_type: CalendarDayType;
		name: string | null;
		source: CalendarSource;
		updated_at: string;
	}>(
		`SELECT date, day_type, name, source, updated_at
		 FROM calendar_days
		 ORDER BY date ASC`
	);

	const years: CalendarYearSummary[] = yearRows.map((r) => ({
		year: r.year,
		source: r.source,
		note: r.note,
		dayCount: r.day_count,
		updatedAt: r.updated_at
	}));

	const days: CalendarDayRecord[] = dayRows.map((r) => ({
		date: r.date,
		dayType: r.day_type,
		name: r.name,
		source: r.source,
		updatedAt: r.updated_at
	}));

	return { years, days };
}

export async function upsertCalendarYear(
	db: DbClient,
	year: number,
	input: UpsertCalendarYearInput = {},
	now: Date = new Date()
): Promise<CalendarStateResponse> {
	if (!Number.isInteger(year) || year < 1970 || year > 2100) {
		throw new AppError('VALIDATION', 'Year must be an integer between 1970 and 2100', {
			fieldErrors: { year: 'Invalid year' }
		});
	}

	const source: CalendarSource = input.source ?? 'owner';
	const yearPrefix = `${year}-`;
	const days = input.days ?? [];

	for (const d of days) {
		if (!isValidDate(d.date) || !d.date.startsWith(yearPrefix)) {
			throw new AppError('VALIDATION', `Invalid date "${d.date}" for year ${year}`, {
				fieldErrors: { date: `Date must be a valid YYYY-MM-DD in ${year}` }
			});
		}
		if (d.dayType !== 'holiday' && d.dayType !== 'workday') {
			throw new AppError('VALIDATION', 'Day type must be holiday or workday');
		}
	}

	const ts = now.toISOString();
	await db.transaction(async (tx) => {
		await tx.execute(
			`INSERT INTO calendar_years (year, source, note, updated_at)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT(year) DO UPDATE SET
			   source = CASE WHEN calendar_years.source = 'owner' AND excluded.source = 'bundled' THEN 'owner' ELSE excluded.source END,
			   note = COALESCE(excluded.note, calendar_years.note),
			   updated_at = excluded.updated_at`,
			[year, source, input.note?.trim() || null, ts]
		);

		if (input.days !== undefined) {
			if (source === 'bundled') {
				// CAL-02: Owner edits take precedence over bundled data.
				await tx.execute(
					`DELETE FROM calendar_days WHERE SUBSTR(date, 1, 4) = ? AND source = 'bundled'`,
					[String(year)]
				);
				for (const d of days) {
					await tx.execute(
						`INSERT INTO calendar_days (date, day_type, name, source, updated_at)
						 VALUES (?, ?, ?, 'bundled', ?)
						 ON CONFLICT DO NOTHING`,
						[d.date, d.dayType, d.name?.trim() || null, ts]
					);
				}
			} else {
				await tx.execute(`DELETE FROM calendar_days WHERE SUBSTR(date, 1, 4) = ?`, [String(year)]);
				for (const d of days) {
					await tx.execute(
						`INSERT INTO calendar_days (date, day_type, name, source, updated_at)
						 VALUES (?, ?, ?, 'owner', ?)`,
						[d.date, d.dayType, d.name?.trim() || null, ts]
					);
				}
			}
		}
	});

	return getCalendarState(db);
}

export async function upsertCalendarDay(
	db: DbClient,
	input: CalendarDayInput,
	now: Date = new Date()
): Promise<CalendarStateResponse> {
	if (!isValidDate(input.date)) {
		throw new AppError('VALIDATION', 'Invalid calendar date (expected YYYY-MM-DD)', {
			fieldErrors: { date: 'Invalid calendar date' }
		});
	}
	if (input.dayType !== 'holiday' && input.dayType !== 'workday') {
		throw new AppError('VALIDATION', 'Day type must be holiday or workday', {
			fieldErrors: { dayType: 'Must be holiday or workday' }
		});
	}

	const year = Number(input.date.slice(0, 4));
	const source: CalendarSource = input.source ?? 'owner';
	const ts = now.toISOString();

	await db.transaction(async (tx) => {
		await tx.execute(
			`INSERT INTO calendar_years (year, source, note, updated_at)
			 VALUES (?, ?, NULL, ?)
			 ON CONFLICT(year) DO UPDATE SET updated_at = excluded.updated_at`,
			[year, source, ts]
		);

		await tx.execute(
			`INSERT INTO calendar_days (date, day_type, name, source, updated_at)
			 VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(date) DO UPDATE SET
			   day_type = excluded.day_type,
			   name = excluded.name,
			   source = excluded.source,
			   updated_at = excluded.updated_at`,
			[input.date, input.dayType, input.name?.trim() || null, source, ts]
		);
	});

	return getCalendarState(db);
}

export async function deleteCalendarDay(
	db: DbClient,
	date: string
): Promise<CalendarStateResponse> {
	if (!isValidDate(date)) {
		throw new AppError('VALIDATION', 'Invalid calendar date');
	}
	await db.execute('DELETE FROM calendar_days WHERE date = ?', [date]);
	return getCalendarState(db);
}

export async function deleteCalendarYear(
	db: DbClient,
	year: number
): Promise<CalendarStateResponse> {
	await db.transaction(async (tx) => {
		await tx.execute('DELETE FROM calendar_days WHERE SUBSTR(date, 1, 4) = ?', [String(year)]);
		await tx.execute('DELETE FROM calendar_years WHERE year = ?', [year]);
	});
	return getCalendarState(db);
}
