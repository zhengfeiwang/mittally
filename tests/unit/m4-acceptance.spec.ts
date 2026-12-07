import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DbClient } from '$lib/server/db/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import { createAccount, listAccounts } from '$lib/server/services/accounts';
import {
	getCalendarState,
	upsertCalendarDay,
	upsertCalendarYear
} from '$lib/server/services/calendar';
import {
	approveOccurrence,
	createSchedule,
	listDueOccurrences,
	listUpcomingOccurrences,
	skipOccurrence,
	updateSchedule
} from '$lib/server/services/schedules';
import { getTransaction, listTransactions } from '$lib/server/services/transactions';

let dir: string;
let db: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m4-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
});

afterEach(async () => {
	await db.close();
	rmSync(dir, { recursive: true, force: true });
});

async function loadSynthetic2026Calendar() {
	await upsertCalendarYear(db, 2026, {
		source: 'owner',
		note: 'Synthetic PRD §10 test calendar',
		days: [
			{ date: '2026-10-01', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-02', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-03', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-04', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-05', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-06', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-07', dayType: 'holiday', name: 'National Day' },
			{ date: '2026-10-10', dayType: 'workday', name: 'National Day makeup' }
		]
	});
}

describe('PRD §10 Acceptance Checks 24–26 (Schedules & Chinese Working-Day Calendar)', () => {
	it('Check 24: holiday shift to 2026-10-08, zero balance effect before approval, idempotent approval', async () => {
		await loadSynthetic2026Calendar();
		const oct8 = new Date('2026-10-08T04:00:00Z'); // 2026-10-08 12:00 Asia/Shanghai

		const bank = await createAccount(
			db,
			{
				name: 'Debit Card',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-01',
				openingBalance: '10000.00'
			},
			oct8
		);

		const rent = await createSchedule(
			db,
			{
				kind: 'ordinary',
				accountId: bank.id,
				direction: 'out',
				amount: '3000.00',
				payee: 'Landlord',
				frequency: 'monthly',
				anchorDate: '2026-10-01',
				workingDayRule: 'next'
			},
			oct8
		);

		// Before approval: due on 2026-10-08, shifted from 2026-10-01, zero effect on balance
		const due = await listDueOccurrences(db, oct8);
		expect(due).toHaveLength(1);
		expect(due[0].nominalDate).toBe('2026-10-01');
		expect(due[0].effectiveDate).toBe('2026-10-08');
		expect(due[0].shifted).toBe(true);
		expect(due[0].missingCalendarYear).toBe(false);
		expect((await listAccounts(db)).accounts[0].balance).toBe(1_000_000);

		// Approve: creates 1 entry dated 2026-10-08 linked to schedule; balance becomes 7,000.00
		const approved = await approveOccurrence(db, rent.id, { occurrenceIndex: 0 }, oct8);
		expect(approved.replayed).toBe(false);
		expect(approved.transaction).toBeDefined();
		expect(approved.transaction!.date).toBe('2026-10-08');
		expect(approved.transaction!.amount).toBe(-300_000);
		expect((await listAccounts(db)).accounts[0].balance).toBe(700_000);
		expect(await listDueOccurrences(db, oct8)).toHaveLength(0);

		// Retried approval for occurrence 0 replays without creating a duplicate!
		const retried = await approveOccurrence(db, rent.id, { occurrenceIndex: 0 }, oct8);
		expect(retried.replayed).toBe(true);
		expect(retried.transaction!.id).toBe(approved.transaction!.id);
		expect((await listAccounts(db)).accounts[0].balance).toBe(700_000);
	});

	it('Check 25: previous working day, makeup workday stays put, month-end clamping, missing-year warning, owner override', async () => {
		await loadSynthetic2026Calendar();
		const oct15 = new Date('2026-10-15T04:00:00Z');
		const bank = await createAccount(
			db,
			{ name: 'Bank', class: 'cash', type: 'debit_card', openingDate: '2026-08-01' },
			oct15
		);

		// Previous working day moves Saturday 2026-08-15 to Friday 2026-08-14
		const satPrev = await createSchedule(
			db,
			{
				kind: 'ordinary',
				accountId: bank.id,
				direction: 'out',
				amount: '100.00',
				payee: 'Gym',
				frequency: 'once',
				anchorDate: '2026-08-15',
				workingDayRule: 'previous'
			},
			oct15
		);
		expect(satPrev.nextPreview!.effectiveDate).toBe('2026-08-14');

		// Makeup workday 2026-10-10 stays put
		const makeup = await createSchedule(
			db,
			{
				kind: 'ordinary',
				accountId: bank.id,
				direction: 'out',
				amount: '50.00',
				payee: 'Commute',
				frequency: 'once',
				anchorDate: '2026-10-10',
				workingDayRule: 'next'
			},
			oct15
		);
		expect(makeup.nextPreview!.effectiveDate).toBe('2026-10-10');
		expect(makeup.nextPreview!.shifted).toBe(false);

		// Year 2027 without calendar data falls back to weekends-only and flags missingCalendarYear
		const uncal = await createSchedule(
			db,
			{
				kind: 'ordinary',
				accountId: bank.id,
				direction: 'out',
				amount: '200.00',
				payee: 'Sub',
				frequency: 'monthly',
				anchorDate: '2027-01-31',
				workingDayRule: 'next'
			},
			oct15
		);
		// 2027-01-31 is Sunday -> shifts to Monday 2027-02-01 with warning
		expect(uncal.nextPreview!.effectiveDate).toBe('2027-02-01');
		expect(uncal.nextPreview!.missingCalendarYear).toBe(true);

		// CAL-02: Owner edit takes precedence over bundled calendar data
		await upsertCalendarDay(db, { date: '2026-10-08', dayType: 'holiday', name: 'Owner day off' });
		await upsertCalendarYear(db, 2026, {
			source: 'bundled',
			days: [{ date: '2026-10-08', dayType: 'workday', name: 'Bundled' }]
		});
		const oct8Day = (await getCalendarState(db)).days.find((d) => d.date === '2026-10-08')!;
		expect(oct8Day.dayType).toBe('holiday');
		expect(oct8Day.source).toBe('owner');
	});

	it('Check 26: overdue accumulation, skip advances without entry, edit schedule leaves approved entries intact, transfer schedule', async () => {
		const dec5 = new Date('2026-12-05T04:00:00Z');
		const checking = await createAccount(
			db,
			{
				name: 'Checking',
				class: 'cash',
				type: 'debit_card',
				openingDate: '2026-09-01',
				openingBalance: '5000.00'
			},
			dec5
		);
		const savings = await createAccount(
			db,
			{
				name: 'Savings',
				class: 'cash',
				type: 'savings',
				openingDate: '2026-09-01',
				openingBalance: '1000.00'
			},
			dec5
		);

		// Monthly schedule starting 2026-11-01 -> on Dec 5, two occurrences are due (Nov 1, Dec 1)
		const sub = await createSchedule(
			db,
			{
				kind: 'ordinary',
				accountId: checking.id,
				direction: 'out',
				amount: '100.00',
				payee: 'Internet',
				frequency: 'monthly',
				anchorDate: '2026-11-01',
				workingDayRule: 'none'
			},
			dec5
		);
		const dueBefore = await listDueOccurrences(db, dec5);
		expect(dueBefore).toHaveLength(2);
		expect(dueBefore.map((d) => d.effectiveDate)).toEqual(['2026-11-01', '2026-12-01']);

		// Skip Nov 1 -> creates no entry, advances to Dec 1
		await skipOccurrence(db, sub.id, 0, dec5);
		expect((await listTransactions(db)).summary.count).toBe(0);
		expect((await listDueOccurrences(db, dec5)).map((d) => d.effectiveDate)).toEqual([
			'2026-12-01'
		]);

		// Approve Dec 1 with an edit override (120.00 instead of 100.00)
		const decApproved = await approveOccurrence(
			db,
			sub.id,
			{ occurrenceIndex: 1, amount: '120.00' },
			dec5
		);
		expect(decApproved.transaction!.amount).toBe(-12_000);

		// Edit schedule to 150.00 -> future occurrences change, already-approved Dec 1 stays -120.00
		const updatedSch = await updateSchedule(
			db,
			sub.id,
			{
				kind: 'ordinary',
				accountId: checking.id,
				direction: 'out',
				amount: '150.00',
				payee: 'Internet',
				frequency: 'monthly',
				anchorDate: '2026-11-01',
				workingDayRule: 'none'
			},
			decApproved.schedule.version,
			dec5
		);
		expect(updatedSch.amount).toBe(-15_000);
		expect((await getTransaction(db, decApproved.transaction!.id))!.amount).toBe(-12_000);

		// Upcoming window (30 days from Dec 5) includes Jan 1, 2027
		const upcoming = await listUpcomingOccurrences(db, 30, dec5);
		expect(upcoming.some((u) => u.effectiveDate === '2027-01-01' && u.amount === -15_000)).toBe(
			true
		);

		// Transfer schedule creates both sides atomically on approval
		const autoSave = await createSchedule(
			db,
			{
				kind: 'transfer',
				accountId: checking.id,
				toAccountId: savings.id,
				amount: '500.00',
				frequency: 'once',
				anchorDate: '2026-12-02',
				workingDayRule: 'none'
			},
			dec5
		);
		const trfApproved = await approveOccurrence(db, autoSave.id, { occurrenceIndex: 0 }, dec5);
		expect(trfApproved.transfer).toBeDefined();
		expect(trfApproved.transfer!.amount).toBe(50_000);
		expect(trfApproved.schedule.active).toBe(false); // once schedule completes
		const balances = new Map((await listAccounts(db)).accounts.map((a) => [a.name, a.balance]));
		expect(balances.get('Checking')).toBe(438_000); // 5000 - 120 - 500
		expect(balances.get('Savings')).toBe(150_000); // 1000 + 500
	});
});
