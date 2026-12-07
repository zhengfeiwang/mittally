import { randomUUID } from 'node:crypto';
import type {
	MoneyDirection,
	ScheduleFrequency,
	ScheduleKind,
	ScheduleLineView,
	ScheduleOccurrence,
	ScheduleView,
	TagRef,
	TransactionView,
	TransferView,
	WorkingDayRule
} from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { isFutureDate, isValidDate, todayShanghai } from '../domain/dates.ts';
import { formatFen, parseFen } from '../domain/money.ts';
import {
	addDays,
	computeOccurrence,
	generateOccurrencesThrough,
	type RecurrenceSpec,
	type WorkingDayCalendar
} from '../domain/schedule.ts';
import { loadWorkingDayCalendar } from './calendar.ts';
import { AppError } from './errors.ts';
import { findOrCreatePayee } from './payees.ts';
import { findOrCreateTag, getTag } from './tags.ts';
import { getTransaction, type TransactionLineInput } from './transactions.ts';
import { getTransfer } from './transfers.ts';

export interface ScheduleInput {
	kind: ScheduleKind;
	accountId: string;
	toAccountId?: string | null;
	direction?: MoneyDirection;
	amount: string;
	payee?: string;
	notes?: string;
	categoryId?: string | null;
	tagIds?: string[];
	newTagNames?: string[];
	lines?: TransactionLineInput[];
	frequency: ScheduleFrequency;
	interval?: number;
	anchorDate: string;
	endDate?: string | null;
	endAfterCount?: number | null;
	workingDayRule?: WorkingDayRule;
	active?: boolean;
}

export interface ApproveOccurrenceInput {
	occurrenceIndex?: number;
	date?: string;
	amount?: string;
	direction?: MoneyDirection;
	notes?: string;
	lines?: TransactionLineInput[];
	tagIds?: string[];
	newTagNames?: string[];
}

export interface ApproveOccurrenceResult {
	replayed: boolean;
	occurrenceIndex: number;
	transaction?: TransactionView;
	transfer?: TransferView;
	schedule: ScheduleView;
}

interface ScheduleRow {
	id: string;
	kind: ScheduleKind;
	account_id: string;
	account_name: string;
	to_account_id: string | null;
	to_account_name: string | null;
	payee_id: string | null;
	payee_name: string | null;
	amount: number;
	notes: string | null;
	frequency: ScheduleFrequency;
	interval: number;
	anchor_date: string;
	end_date: string | null;
	end_after_count: number | null;
	working_day_rule: WorkingDayRule;
	next_occurrence: number;
	active: number;
	version: number;
}

interface ScheduleLineRow {
	id: string;
	schedule_id: string;
	position: number;
	amount: number;
	category_id: string | null;
	category_name: string | null;
	memo: string | null;
}

const SELECT_SCHEDULES = `
	SELECT
		s.id,
		s.kind,
		s.account_id,
		a.name AS account_name,
		s.to_account_id,
		ta.name AS to_account_name,
		s.payee_id,
		p.name AS payee_name,
		s.amount,
		s.notes,
		s.frequency,
		s.interval,
		s.anchor_date,
		s.end_date,
		s.end_after_count,
		s.working_day_rule,
		s.next_occurrence,
		s.active,
		s.version
	FROM schedules s
	JOIN accounts a ON a.id = s.account_id
	LEFT JOIN accounts ta ON ta.id = s.to_account_id
	LEFT JOIN payees p ON p.id = s.payee_id
`;

function toRecurrenceSpec(row: ScheduleRow): RecurrenceSpec {
	return {
		frequency: row.frequency,
		interval: row.interval,
		anchorDate: row.anchor_date,
		endDate: row.end_date,
		endAfterCount: row.end_after_count,
		workingDayRule: row.working_day_rule,
		nextOccurrence: row.next_occurrence
	};
}

async function hydrateSchedules(
	db: DbClient,
	rows: ScheduleRow[],
	calendar: WorkingDayCalendar
): Promise<ScheduleView[]> {
	if (rows.length === 0) return [];
	const ids = rows.map((r) => r.id);
	const ph = ids.map(() => '?').join(', ');

	const lineRows = await db.query<ScheduleLineRow>(
		`SELECT
			sl.id,
			sl.schedule_id,
			sl.position,
			sl.amount,
			sl.category_id,
			c.name AS category_name,
			sl.memo
		 FROM schedule_lines sl
		 LEFT JOIN categories c ON c.id = sl.category_id
		 WHERE sl.schedule_id IN (${ph})
		 ORDER BY sl.position ASC`,
		ids
	);

	const lineIds = lineRows.map((l) => l.id);
	const tagsByLine = new Map<string, TagRef[]>();
	if (lineIds.length > 0) {
		const lph = lineIds.map(() => '?').join(', ');
		const tagRows = await db.query<{
			line_id: string;
			tag_id: string;
			tag_name: string;
			tag_archived: number;
		}>(
			`SELECT slt.line_id, tg.id AS tag_id, tg.name AS tag_name, tg.archived AS tag_archived
			 FROM schedule_line_tags slt
			 JOIN tags tg ON tg.id = slt.tag_id
			 WHERE slt.line_id IN (${lph})
			 ORDER BY tg.name_normalized ASC`,
			lineIds
		);
		for (const tr of tagRows) {
			const list = tagsByLine.get(tr.line_id) ?? [];
			list.push({ id: tr.tag_id, name: tr.tag_name, archived: tr.tag_archived === 1 });
			tagsByLine.set(tr.line_id, list);
		}
	}

	const linesBySchedule = new Map<string, ScheduleLineView[]>();
	for (const l of lineRows) {
		const list = linesBySchedule.get(l.schedule_id) ?? [];
		list.push({
			id: l.id,
			position: l.position,
			amount: l.amount,
			categoryId: l.category_id,
			categoryName: l.category_name,
			memo: l.memo,
			tags: tagsByLine.get(l.id) ?? []
		});
		linesBySchedule.set(l.schedule_id, list);
	}

	return rows.map((row) => {
		const next =
			row.active === 1
				? computeOccurrence(toRecurrenceSpec(row), row.next_occurrence, calendar)
				: null;
		return {
			id: row.id,
			kind: row.kind,
			accountId: row.account_id,
			accountName: row.account_name,
			toAccountId: row.to_account_id,
			toAccountName: row.to_account_name,
			payeeId: row.payee_id,
			payeeName: row.payee_name,
			amount: row.amount,
			notes: row.notes,
			frequency: row.frequency,
			interval: row.interval,
			anchorDate: row.anchor_date,
			endDate: row.end_date,
			endAfterCount: row.end_after_count,
			workingDayRule: row.working_day_rule,
			nextOccurrence: row.next_occurrence,
			active: row.active === 1,
			version: row.version,
			lines: linesBySchedule.get(row.id) ?? [],
			nextPreview: next
				? {
						nominalDate: next.nominalDate,
						effectiveDate: next.effectiveDate,
						shifted: next.shifted,
						missingCalendarYear: next.missingCalendarYear
					}
				: null
		};
	});
}

export async function listSchedules(db: DbClient): Promise<ScheduleView[]> {
	const calendar = await loadWorkingDayCalendar(db);
	const rows = await db.query<ScheduleRow>(
		`${SELECT_SCHEDULES} ORDER BY s.active DESC, s.anchor_date ASC, s.id ASC`
	);
	return hydrateSchedules(db, rows, calendar);
}

export async function getSchedule(db: DbClient, id: string): Promise<ScheduleView | null> {
	const calendar = await loadWorkingDayCalendar(db);
	const row = await db.queryOne<ScheduleRow>(`${SELECT_SCHEDULES} WHERE s.id = ?`, [id]);
	return row ? (await hydrateSchedules(db, [row], calendar))[0] : null;
}

interface PreparedScheduleLine {
	amount: number;
	categoryId: string | null;
	memo: string | null;
	tagIds: string[];
	newTagNames: string[];
}

async function validateScheduleInput(
	db: DbClient,
	input: ScheduleInput
): Promise<{
	signedFen: number;
	interval: number;
	endDate: string | null;
	endAfterCount: number | null;
	workingDayRule: WorkingDayRule;
	notes: string | null;
	lines: PreparedScheduleLine[];
}> {
	const fieldErrors: Record<string, string> = {};

	if (input.kind !== 'ordinary' && input.kind !== 'transfer') {
		fieldErrors.kind = 'Schedule kind must be ordinary or transfer';
	}
	if (!input.accountId) {
		fieldErrors.accountId = 'Account is required';
	}
	if (input.kind === 'transfer') {
		if (!input.toAccountId) {
			fieldErrors.toAccountId = 'Destination account is required';
		} else if (input.toAccountId === input.accountId) {
			fieldErrors.toAccountId = 'Source and destination accounts must be different';
		}
	}

	const parsedAmount = parseFen((input.amount ?? '').trim());
	if (!parsedAmount.ok) {
		fieldErrors.amount = parsedAmount.error;
	} else if (parsedAmount.fen <= 0) {
		fieldErrors.amount = 'Amount must be greater than zero';
	}

	if (!isValidDate(input.anchorDate ?? '')) {
		fieldErrors.anchorDate = 'Invalid anchor date (expected YYYY-MM-DD)';
	}

	const endDate = input.endDate?.trim() || null;
	if (endDate) {
		if (!isValidDate(endDate)) {
			fieldErrors.endDate = 'Invalid end date (expected YYYY-MM-DD)';
		} else if (isValidDate(input.anchorDate) && endDate < input.anchorDate) {
			fieldErrors.endDate = 'End date must be on or after start date';
		}
	}

	const interval = input.interval ?? 1;
	if (!Number.isInteger(interval) || interval < 1) {
		fieldErrors.interval = 'Interval must be at least 1';
	}

	const endAfterCount =
		input.endAfterCount !== undefined && input.endAfterCount !== null
			? Number(input.endAfterCount)
			: null;
	if (endAfterCount !== null && (!Number.isInteger(endAfterCount) || endAfterCount < 1)) {
		fieldErrors.endAfterCount = 'Occurrence limit must be at least 1';
	}

	const workingDayRule: WorkingDayRule = input.workingDayRule ?? 'none';

	if (Object.keys(fieldErrors).length > 0 || !parsedAmount.ok) {
		throw new AppError('VALIDATION', 'Please fix the highlighted fields', { fieldErrors });
	}

	const acc = await db.queryOne<{ id: string; archived: number }>(
		'SELECT id, archived FROM accounts WHERE id = ?',
		[input.accountId]
	);
	if (!acc) {
		throw new AppError('VALIDATION', 'Selected account does not exist', {
			fieldErrors: { accountId: 'Selected account does not exist' }
		});
	}
	if (acc.archived === 1) {
		throw new AppError('VALIDATION', 'Cannot schedule on an archived account', {
			fieldErrors: { accountId: 'Account is archived' }
		});
	}

	if (input.kind === 'transfer' && input.toAccountId) {
		const toAcc = await db.queryOne<{ id: string; archived: number }>(
			'SELECT id, archived FROM accounts WHERE id = ?',
			[input.toAccountId]
		);
		if (!toAcc || toAcc.archived === 1) {
			throw new AppError('VALIDATION', 'Destination account must exist and be active', {
				fieldErrors: { toAccountId: 'Destination account is invalid or archived' }
			});
		}
	}

	const direction: MoneyDirection = input.kind === 'transfer' ? 'out' : (input.direction ?? 'out');
	const signedFen =
		input.kind === 'transfer'
			? parsedAmount.fen
			: direction === 'out'
				? -parsedAmount.fen
				: parsedAmount.fen;

	let lines: PreparedScheduleLine[];
	if (input.kind === 'transfer') {
		lines = [
			{
				amount: parsedAmount.fen,
				categoryId: null,
				memo: null,
				tagIds: input.tagIds ?? [],
				newTagNames: input.newTagNames ?? []
			}
		];
	} else if (input.lines && input.lines.length > 0) {
		lines = [];
		let sum = 0;
		for (let i = 0; i < input.lines.length; i++) {
			const l = input.lines[i];
			const p = parseFen((l.amount ?? '').trim());
			if (!p.ok || p.fen <= 0) {
				throw new AppError('VALIDATION', `Line ${i + 1} amount must be greater than zero`, {
					fieldErrors: { lines: `Line ${i + 1} amount is invalid` }
				});
			}
			const lDir = l.direction ?? direction;
			const lFen = lDir === 'out' ? -p.fen : p.fen;
			sum += lFen;
			lines.push({
				amount: lFen,
				categoryId: l.categoryId || null,
				memo: l.memo?.trim() || null,
				tagIds: l.tagIds ?? [],
				newTagNames: l.newTagNames ?? []
			});
		}
		if (sum !== signedFen) {
			const rem = signedFen - sum;
			throw new AppError(
				'VALIDATION',
				`Split lines must sum to total (remaining: CNY ${formatFen(rem)})`,
				{ fieldErrors: { lines: `Lines do not sum to total (remaining: CNY ${formatFen(rem)})` } }
			);
		}
	} else {
		lines = [
			{
				amount: signedFen,
				categoryId: input.categoryId || null,
				memo: null,
				tagIds: input.tagIds ?? [],
				newTagNames: input.newTagNames ?? []
			}
		];
	}

	return {
		signedFen,
		interval,
		endDate,
		endAfterCount,
		workingDayRule,
		notes: input.notes?.trim() || null,
		lines
	};
}

async function writeScheduleLines(
	db: DbClient,
	scheduleId: string,
	lines: PreparedScheduleLine[],
	now: Date
): Promise<void> {
	const insertLineSql = `INSERT INTO schedule_lines (id, schedule_id, position, amount, category_id, memo)
		 VALUES (?, ?, ?, ?, ?, ?)`;
	const insertTagSql =
		'INSERT INTO schedule_line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

	for (let position = 0; position < lines.length; position++) {
		const line = lines[position];
		const resolvedTags = new Set<string>();
		for (const tagId of line.tagIds) {
			const tg = await getTag(db, tagId);
			if (!tg || tg.archived) {
				throw new AppError('VALIDATION', 'Selected tag is invalid or archived');
			}
			resolvedTags.add(tg.id);
		}
		for (const rawName of line.newTagNames) {
			if (!rawName.trim()) continue;
			resolvedTags.add((await findOrCreateTag(db, rawName, now)).tag.id);
		}

		const lineId = randomUUID();
		await db.execute(insertLineSql, [
			lineId,
			scheduleId,
			position,
			line.amount,
			line.categoryId,
			line.memo
		]);
		for (const tagId of resolvedTags) {
			await db.execute(insertTagSql, [lineId, tagId]);
		}
	}
}

export async function createSchedule(
	db: DbClient,
	input: ScheduleInput,
	now: Date = new Date()
): Promise<ScheduleView> {
	const prepared = await validateScheduleInput(db, input);
	const id = randomUUID();
	const ts = now.toISOString();

	await db.transaction(async (tx) => {
		const payeeId =
			input.kind === 'ordinary' && input.payee?.trim()
				? (await findOrCreatePayee(tx, input.payee, now)).payee.id
				: null;

		await tx.execute(
			`INSERT INTO schedules
			 (id, kind, account_id, to_account_id, payee_id, amount, notes, frequency, interval,
			  anchor_date, end_date, end_after_count, working_day_rule, next_occurrence, active, version,
			  created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?)`,
			[
				id,
				input.kind,
				input.accountId,
				input.kind === 'transfer' ? input.toAccountId : null,
				payeeId,
				prepared.signedFen,
				prepared.notes,
				input.frequency,
				prepared.interval,
				input.anchorDate,
				prepared.endDate,
				prepared.endAfterCount,
				prepared.workingDayRule,
				input.active === false ? 0 : 1,
				ts,
				ts
			]
		);

		await writeScheduleLines(tx, id, prepared.lines, now);
	});

	return (await getSchedule(db, id))!;
}

/** SCH-07: Editing a schedule affects future occurrences only; already-approved entries are unchanged. */
export async function updateSchedule(
	db: DbClient,
	id: string,
	input: ScheduleInput,
	expectedVersion: number,
	now: Date = new Date()
): Promise<ScheduleView> {
	const current = await getSchedule(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Schedule not found');
	if (current.version !== expectedVersion) {
		throw new AppError(
			'CONFLICT',
			'This schedule was modified elsewhere. Reload and review before saving.',
			{ current }
		);
	}

	const prepared = await validateScheduleInput(db, input);
	const ts = now.toISOString();

	await db.transaction(async (tx) => {
		const payeeId =
			input.kind === 'ordinary' && input.payee?.trim()
				? (await findOrCreatePayee(tx, input.payee, now)).payee.id
				: null;

		await tx.execute(
			`UPDATE schedules
			 SET kind = ?, account_id = ?, to_account_id = ?, payee_id = ?, amount = ?, notes = ?,
			     frequency = ?, interval = ?, anchor_date = ?, end_date = ?, end_after_count = ?,
			     working_day_rule = ?, active = ?, version = version + 1, updated_at = ?
			 WHERE id = ?`,
			[
				input.kind,
				input.accountId,
				input.kind === 'transfer' ? input.toAccountId : null,
				payeeId,
				prepared.signedFen,
				prepared.notes,
				input.frequency,
				prepared.interval,
				input.anchorDate,
				prepared.endDate,
				prepared.endAfterCount,
				prepared.workingDayRule,
				input.active === undefined ? (current.active ? 1 : 0) : input.active ? 1 : 0,
				ts,
				id
			]
		);

		await tx.execute('DELETE FROM schedule_lines WHERE schedule_id = ?', [id]);
		await writeScheduleLines(tx, id, prepared.lines, now);
	});

	return (await getSchedule(db, id))!;
}

export async function setScheduleActive(
	db: DbClient,
	id: string,
	active: boolean,
	now: Date = new Date()
): Promise<ScheduleView> {
	const current = await getSchedule(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Schedule not found');
	await db.execute(
		'UPDATE schedules SET active = ?, version = version + 1, updated_at = ? WHERE id = ?',
		[active ? 1 : 0, now.toISOString(), id]
	);
	return (await getSchedule(db, id))!;
}

export async function deleteSchedule(db: DbClient, id: string): Promise<void> {
	const current = await getSchedule(db, id);
	if (!current) throw new AppError('NOT_FOUND', 'Schedule not found');
	await db.execute('DELETE FROM schedules WHERE id = ?', [id]);
}

function toScheduleOccurrence(
	sch: ScheduleView,
	occ: {
		occurrenceIndex: number;
		nominalDate: string;
		effectiveDate: string;
		shifted: boolean;
		missingCalendarYear: boolean;
	}
): ScheduleOccurrence {
	return {
		scheduleId: sch.id,
		scheduleKind: sch.kind,
		accountId: sch.accountId,
		accountName: sch.accountName,
		toAccountId: sch.toAccountId,
		toAccountName: sch.toAccountName,
		payeeName: sch.payeeName,
		amount: sch.amount,
		notes: sch.notes,
		occurrenceIndex: occ.occurrenceIndex,
		nominalDate: occ.nominalDate,
		effectiveDate: occ.effectiveDate,
		shifted: occ.shifted,
		missingCalendarYear: occ.missingCalendarYear,
		lines: sch.lines
	};
}

/** SCH-05 & SCH-06: All active occurrences with effectiveDate <= today, oldest first. */
export async function listDueOccurrences(
	db: DbClient,
	now: Date = new Date()
): Promise<ScheduleOccurrence[]> {
	const today = todayShanghai(now);
	const calendar = await loadWorkingDayCalendar(db);
	const rows = await db.query<ScheduleRow>(`${SELECT_SCHEDULES} WHERE s.active = 1`);
	const hydrated = await hydrateSchedules(db, rows, calendar);

	const due: ScheduleOccurrence[] = [];
	for (let i = 0; i < rows.length; i++) {
		const spec = toRecurrenceSpec(rows[i]);
		const occs = generateOccurrencesThrough(spec, today, calendar);
		for (const occ of occs) {
			due.push(toScheduleOccurrence(hydrated[i], occ));
		}
	}

	due.sort(
		(a, b) =>
			a.effectiveDate.localeCompare(b.effectiveDate) ||
			a.scheduleId.localeCompare(b.scheduleId) ||
			a.occurrenceIndex - b.occurrenceIndex
	);
	return due;
}

/** SCH-08 & RPT-10: Active occurrences with today < effectiveDate <= today + windowDays. */
export async function listUpcomingOccurrences(
	db: DbClient,
	windowDays = 30,
	now: Date = new Date()
): Promise<ScheduleOccurrence[]> {
	const today = todayShanghai(now);
	const through = addDays(today, Math.max(1, Math.min(windowDays, 365)));
	const calendar = await loadWorkingDayCalendar(db);
	const rows = await db.query<ScheduleRow>(`${SELECT_SCHEDULES} WHERE s.active = 1`);
	const hydrated = await hydrateSchedules(db, rows, calendar);

	const upcoming: ScheduleOccurrence[] = [];
	for (let i = 0; i < rows.length; i++) {
		const spec = toRecurrenceSpec(rows[i]);
		const occs = generateOccurrencesThrough(spec, through, calendar);
		for (const occ of occs) {
			if (occ.effectiveDate > today) {
				upcoming.push(toScheduleOccurrence(hydrated[i], occ));
			}
		}
	}

	upcoming.sort(
		(a, b) =>
			a.effectiveDate.localeCompare(b.effectiveDate) ||
			a.scheduleId.localeCompare(b.scheduleId) ||
			a.occurrenceIndex - b.occurrenceIndex
	);
	return upcoming;
}

/**
 * SCH-05 & SCH-06: Approve one scheduled occurrence, creating an ordinary entry or transfer pair
 * linked to (schedule_id, schedule_occurrence) and advancing next_occurrence atomically.
 */
export async function approveOccurrence(
	db: DbClient,
	scheduleId: string,
	overrides: ApproveOccurrenceInput = {},
	now: Date = new Date()
): Promise<ApproveOccurrenceResult> {
	const calendar = await loadWorkingDayCalendar(db);
	const row = await db.queryOne<ScheduleRow>(`${SELECT_SCHEDULES} WHERE s.id = ?`, [scheduleId]);
	if (!row) throw new AppError('NOT_FOUND', 'Schedule not found');

	const occIndex = overrides.occurrenceIndex ?? row.next_occurrence;

	const existing = await db.queryOne<{ id: string; kind: string; transfer_id: string | null }>(
		`SELECT id, kind, transfer_id FROM transactions
		 WHERE schedule_id = ? AND schedule_occurrence = ? LIMIT 1`,
		[scheduleId, occIndex]
	);
	if (existing) {
		return {
			replayed: true,
			occurrenceIndex: occIndex,
			...(existing.kind === 'transfer' && existing.transfer_id
				? { transfer: (await getTransfer(db, existing.transfer_id))! }
				: { transaction: (await getTransaction(db, existing.id))! }),
			schedule: (await getSchedule(db, scheduleId))!
		};
	}

	if (row.active !== 1) {
		throw new AppError('VALIDATION', 'Schedule is paused or completed');
	}
	if (occIndex !== row.next_occurrence) {
		throw new AppError(
			'CONFLICT',
			`Expected occurrence ${row.next_occurrence} (oldest due first), received ${occIndex}`
		);
	}

	const spec = toRecurrenceSpec(row);
	const occ = computeOccurrence(spec, occIndex, calendar);
	if (!occ) {
		throw new AppError('VALIDATION', 'No remaining occurrences on this schedule');
	}

	const entryDate = (overrides.date ?? '').trim() || occ.effectiveDate;
	if (!isValidDate(entryDate)) {
		throw new AppError('VALIDATION', 'Invalid calendar date (expected YYYY-MM-DD)', {
			fieldErrors: { date: 'Invalid calendar date' }
		});
	}
	if (isFutureDate(entryDate, now)) {
		throw new AppError('VALIDATION', 'Cannot approve an occurrence dated in the future', {
			fieldErrors: { date: 'Approval date cannot be in the future' }
		});
	}

	const hydrated = (await hydrateSchedules(db, [row], calendar))[0];
	const notes = overrides.notes !== undefined ? overrides.notes.trim() || null : hydrated.notes;
	const ts = now.toISOString();

	let createdTxnId: string | null = null;
	let createdTransferId: string | null = null;

	await db.transaction(async (tx) => {
		if (hydrated.kind === 'transfer') {
			let transferFen = hydrated.amount;
			if (overrides.amount !== undefined && overrides.amount.trim()) {
				const parsed = parseFen(overrides.amount.trim());
				if (!parsed.ok || parsed.fen <= 0) {
					throw new AppError('VALIDATION', 'Transfer amount must be greater than zero', {
						fieldErrors: { amount: 'Invalid amount' }
					});
				}
				transferFen = parsed.fen;
			}

			const tagIds = new Set<string>(
				overrides.tagIds ?? hydrated.lines[0]?.tags.map((t) => t.id) ?? []
			);
			for (const rawName of overrides.newTagNames ?? []) {
				if (rawName.trim()) tagIds.add((await findOrCreateTag(tx, rawName, now)).tag.id);
			}

			createdTransferId = randomUUID();
			const fromTxnId = randomUUID();
			const toTxnId = randomUUID();
			const fromLineId = randomUUID();
			const toLineId = randomUUID();

			const insertTxnSql = `INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, schedule_id, schedule_occurrence, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'transfer', NULL, ?, 'uncleared', ?, ?, ?, 1, ?, ?)`;
			const insertLineSql = `INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, 0, ?, NULL, NULL)`;
			const insertTagSql =
				'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

			await tx.execute(insertTxnSql, [
				fromTxnId,
				hydrated.accountId,
				entryDate,
				-transferFen,
				notes,
				createdTransferId,
				scheduleId,
				occIndex,
				ts,
				ts
			]);
			await tx.execute(insertLineSql, [fromLineId, fromTxnId, -transferFen]);
			for (const tid of tagIds) await tx.execute(insertTagSql, [fromLineId, tid]);

			await tx.execute(insertTxnSql, [
				toTxnId,
				hydrated.toAccountId!,
				entryDate,
				transferFen,
				notes,
				createdTransferId,
				scheduleId,
				occIndex,
				ts,
				ts
			]);
			await tx.execute(insertLineSql, [toLineId, toTxnId, transferFen]);
			for (const tid of tagIds) await tx.execute(insertTagSql, [toLineId, tid]);
		} else {
			const opening = await tx.queryOne<{ date: string }>(
				`SELECT date FROM transactions WHERE account_id = ? AND kind = 'opening_balance' LIMIT 1`,
				[hydrated.accountId]
			);
			if (opening && entryDate < opening.date) {
				throw new AppError(
					'VALIDATION',
					`Date cannot be before account opening date (${opening.date})`,
					{ fieldErrors: { date: `Must be on or after ${opening.date}` } }
				);
			}

			let signedTotal = hydrated.amount;
			if (overrides.amount !== undefined && overrides.amount.trim()) {
				const parsed = parseFen(overrides.amount.trim());
				if (!parsed.ok || parsed.fen <= 0) {
					throw new AppError('VALIDATION', 'Amount must be greater than zero', {
						fieldErrors: { amount: 'Invalid amount' }
					});
				}
				const dir = overrides.direction ?? (hydrated.amount < 0 ? 'out' : 'in');
				signedTotal = dir === 'out' ? -parsed.fen : parsed.fen;
			}

			let linesToWrite: {
				amount: number;
				categoryId: string | null;
				memo: string | null;
				tagIds: string[];
			}[];

			if (overrides.lines && overrides.lines.length > 0) {
				const dir = overrides.direction ?? (signedTotal < 0 ? 'out' : 'in');
				let sum = 0;
				linesToWrite = [];
				for (const l of overrides.lines) {
					const p = parseFen(l.amount.trim());
					if (!p.ok || p.fen <= 0) {
						throw new AppError('VALIDATION', 'Each line amount must be greater than zero');
					}
					const lFen = (l.direction ?? dir) === 'out' ? -p.fen : p.fen;
					sum += lFen;
					const tids = new Set<string>(l.tagIds ?? []);
					for (const n of l.newTagNames ?? []) {
						if (n.trim()) tids.add((await findOrCreateTag(tx, n, now)).tag.id);
					}
					linesToWrite.push({
						amount: lFen,
						categoryId: l.categoryId || null,
						memo: l.memo?.trim() || null,
						tagIds: [...tids]
					});
				}
				if (sum !== signedTotal) {
					throw new AppError('VALIDATION', 'Split lines must sum to the transaction total');
				}
			} else if (hydrated.lines.length === 1) {
				const base = hydrated.lines[0];
				const tids = new Set<string>(overrides.tagIds ?? base.tags.map((t) => t.id));
				for (const n of overrides.newTagNames ?? []) {
					if (n.trim()) tids.add((await findOrCreateTag(tx, n, now)).tag.id);
				}
				linesToWrite = [
					{
						amount: signedTotal,
						categoryId: base.categoryId,
						memo: base.memo,
						tagIds: [...tids]
					}
				];
			} else {
				if (signedTotal !== hydrated.amount) {
					throw new AppError(
						'VALIDATION',
						'When changing the total of a split schedule, provide updated split lines.'
					);
				}
				linesToWrite = hydrated.lines.map((l) => ({
					amount: l.amount,
					categoryId: l.categoryId,
					memo: l.memo,
					tagIds: l.tags.map((t) => t.id)
				}));
			}

			createdTxnId = randomUUID();
			await tx.execute(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, schedule_id, schedule_occurrence, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, 'ordinary', ?, ?, 'uncleared', NULL, ?, ?, 1, ?, ?)`,
				[
					createdTxnId,
					hydrated.accountId,
					entryDate,
					signedTotal,
					hydrated.payeeId,
					notes,
					scheduleId,
					occIndex,
					ts,
					ts
				]
			);

			const insertLineSql = `INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, ?, ?, ?, ?)`;
			const insertTagSql =
				'INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING';

			for (let position = 0; position < linesToWrite.length; position++) {
				const line = linesToWrite[position];
				const lineId = randomUUID();
				await tx.execute(insertLineSql, [
					lineId,
					createdTxnId,
					position,
					line.amount,
					line.categoryId,
					line.memo
				]);
				for (const tid of line.tagIds) await tx.execute(insertTagSql, [lineId, tid]);
			}
		}

		const nextIdx = occIndex + 1;
		const hasNext =
			computeOccurrence({ ...spec, nextOccurrence: nextIdx }, nextIdx, calendar) !== null;
		await tx.execute(
			`UPDATE schedules
			 SET next_occurrence = ?, active = ?, version = version + 1, updated_at = ?
			 WHERE id = ?`,
			[nextIdx, hasNext ? 1 : 0, ts, scheduleId]
		);
	});

	return {
		replayed: false,
		occurrenceIndex: occIndex,
		...(createdTransferId
			? { transfer: (await getTransfer(db, createdTransferId))! }
			: { transaction: (await getTransaction(db, createdTxnId!))! }),
		schedule: (await getSchedule(db, scheduleId))!
	};
}

/** SCH-05: Skip one occurrence without creating a transaction, advancing next_occurrence. */
export async function skipOccurrence(
	db: DbClient,
	scheduleId: string,
	expectedOccurrenceIndex?: number,
	now: Date = new Date()
): Promise<ScheduleView> {
	const calendar = await loadWorkingDayCalendar(db);
	const row = await db.queryOne<ScheduleRow>(`${SELECT_SCHEDULES} WHERE s.id = ?`, [scheduleId]);
	if (!row) throw new AppError('NOT_FOUND', 'Schedule not found');
	if (row.active !== 1) throw new AppError('VALIDATION', 'Schedule is not active');

	const occIndex = expectedOccurrenceIndex ?? row.next_occurrence;
	if (occIndex !== row.next_occurrence) {
		throw new AppError(
			'CONFLICT',
			`Expected occurrence ${row.next_occurrence}, received ${occIndex}`
		);
	}

	const spec = toRecurrenceSpec(row);
	const nextIdx = occIndex + 1;
	const hasNext =
		computeOccurrence({ ...spec, nextOccurrence: nextIdx }, nextIdx, calendar) !== null;

	await db.execute(
		`UPDATE schedules
		 SET next_occurrence = ?, active = ?, version = version + 1, updated_at = ?
		 WHERE id = ?`,
		[nextIdx, hasNext ? 1 : 0, now.toISOString(), scheduleId]
	);

	return (await getSchedule(db, scheduleId))!;
}
