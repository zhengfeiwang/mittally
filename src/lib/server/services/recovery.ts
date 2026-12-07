import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ACCOUNT_TYPES_BY_CLASS } from '../../types.ts';
import type { DbClient } from '../db/client.ts';
import { isValidDate } from '../domain/dates.ts';
import { AppError } from './errors.ts';

export const BACKUP_FORMAT_VERSION = 2;

const accountRowSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	name_normalized: z.string().min(1),
	class: z.enum(['cash', 'credit']),
	type: z.enum(['wallet', 'debit_card', 'savings', 'digital_wallet', 'credit_card', 'other']),
	notes: z.string().nullable().optional().default(null),
	archived: z.number().int().min(0).max(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const categoryRowSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	name_normalized: z.string().min(1),
	archived: z.number().int().min(0).max(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const tagRowSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	name_normalized: z.string().min(1),
	archived: z.number().int().min(0).max(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const payeeRowSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	name_normalized: z.string().min(1),
	last_category_id: z.string().nullable(),
	archived: z.number().int().min(0).max(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const scheduleRowSchema = z.object({
	id: z.string().min(1),
	kind: z.enum(['ordinary', 'transfer']),
	account_id: z.string().min(1),
	to_account_id: z.string().nullable(),
	payee_id: z.string().nullable(),
	amount: z
		.number()
		.int()
		.refine((n) => n !== 0 && Number.isSafeInteger(n), 'nonzero safe int'),
	notes: z.string().nullable(),
	frequency: z.enum(['once', 'daily', 'weekly', 'monthly', 'yearly']),
	interval: z.number().int().min(1),
	anchor_date: z.string().min(1),
	end_date: z.string().nullable(),
	end_after_count: z.number().int().min(1).nullable(),
	working_day_rule: z.enum(['none', 'previous', 'next']),
	next_occurrence: z.number().int().min(0),
	active: z.number().int().min(0).max(1),
	version: z.number().int().min(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const scheduleLineRowSchema = z.object({
	id: z.string().min(1),
	schedule_id: z.string().min(1),
	position: z.number().int().min(0),
	amount: z
		.number()
		.int()
		.refine((n) => n !== 0 && Number.isSafeInteger(n), 'nonzero safe int'),
	category_id: z.string().nullable(),
	memo: z.string().nullable()
});

const scheduleLineTagRowSchema = z.object({
	line_id: z.string().min(1),
	tag_id: z.string().min(1)
});

const transactionRowSchema = z.object({
	id: z.string().min(1),
	account_id: z.string().min(1),
	date: z.string().min(1),
	amount: z
		.number()
		.int()
		.refine((n) => Number.isSafeInteger(n), 'safe int'),
	kind: z.enum(['ordinary', 'opening_balance', 'transfer', 'adjustment']),
	payee_id: z.string().nullable(),
	notes: z.string().nullable(),
	cleared: z.enum(['uncleared', 'cleared', 'reconciled']),
	transfer_id: z.string().nullable(),
	schedule_id: z.string().nullable(),
	schedule_occurrence: z.number().int().min(0).nullable(),
	version: z.number().int().min(1),
	created_at: z.string().min(1),
	updated_at: z.string().min(1)
});

const transactionLineRowSchema = z.object({
	id: z.string().min(1),
	transaction_id: z.string().min(1),
	position: z.number().int().min(0),
	amount: z
		.number()
		.int()
		.refine((n) => n !== 0 && Number.isSafeInteger(n), 'nonzero safe int'),
	category_id: z.string().nullable(),
	memo: z.string().nullable()
});

const lineTagRowSchema = z.object({
	line_id: z.string().min(1),
	tag_id: z.string().min(1)
});

const calendarYearRowSchema = z.object({
	year: z.number().int().min(1970).max(2100),
	source: z.enum(['bundled', 'owner']),
	note: z.string().nullable(),
	updated_at: z.string().min(1)
});

const calendarDayRowSchema = z.object({
	date: z.string().min(1),
	day_type: z.enum(['holiday', 'workday']),
	name: z.string().nullable(),
	source: z.enum(['bundled', 'owner']),
	updated_at: z.string().min(1)
});

const reconciliationRowSchema = z.object({
	id: z.string().min(1),
	account_id: z.string().min(1),
	date: z.string().min(1),
	confirmed_balance: z
		.number()
		.int()
		.refine((n) => Number.isSafeInteger(n), 'safe int'),
	adjustment_transaction_id: z.string().nullable(),
	created_at: z.string().min(1)
});

const backupSchema = z.object({
	formatVersion: z.literal(BACKUP_FORMAT_VERSION),
	exportedAt: z.string().min(1),
	schemaVersion: z.number().int().min(1),
	settings: z.record(z.string(), z.string()),
	accounts: z.array(accountRowSchema),
	categories: z.array(categoryRowSchema),
	tags: z.array(tagRowSchema),
	payees: z.array(payeeRowSchema),
	schedules: z.array(scheduleRowSchema),
	scheduleLines: z.array(scheduleLineRowSchema),
	scheduleLineTags: z.array(scheduleLineTagRowSchema),
	transactions: z.array(transactionRowSchema),
	transactionLines: z.array(transactionLineRowSchema),
	lineTags: z.array(lineTagRowSchema),
	calendarYears: z.array(calendarYearRowSchema),
	calendarDays: z.array(calendarDayRowSchema),
	reconciliations: z.array(reconciliationRowSchema)
});

export type BackupPayload = z.infer<typeof backupSchema>;

export interface RestoreCounts {
	accounts: number;
	categories: number;
	tags: number;
	payees: number;
	transactions: number;
	transactionLines: number;
	schedules: number;
	reconciliations: number;
	calendarDays: number;
}

export interface RestoreResult {
	safetyBackupPath: string | null;
	counts: RestoreCounts;
}

/**
 * STO-03: Export the complete dataset as a versioned JSON object preserving all stable IDs.
 */
export async function exportDataset(db: DbClient, now: Date = new Date()): Promise<BackupPayload> {
	const schemaRow = (await db.queryOne<{ version: number }>(
		'SELECT COALESCE(MAX(version), 1) AS version FROM schema_migrations'
	))!;

	const settingsRows = await db.query<{ key: string; value: string }>(
		'SELECT key, value FROM settings ORDER BY key ASC'
	);
	const settings: Record<string, string> = {};
	for (const r of settingsRows) settings[r.key] = r.value;

	return {
		formatVersion: BACKUP_FORMAT_VERSION,
		exportedAt: now.toISOString(),
		schemaVersion: schemaRow.version,
		settings,
		accounts: await db.query<BackupPayload['accounts'][number]>(
			'SELECT * FROM accounts ORDER BY id ASC'
		),
		categories: await db.query<BackupPayload['categories'][number]>(
			'SELECT * FROM categories ORDER BY id ASC'
		),
		tags: await db.query<BackupPayload['tags'][number]>('SELECT * FROM tags ORDER BY id ASC'),
		payees: await db.query<BackupPayload['payees'][number]>('SELECT * FROM payees ORDER BY id ASC'),
		schedules: await db.query<BackupPayload['schedules'][number]>(
			'SELECT * FROM schedules ORDER BY id ASC'
		),
		scheduleLines: await db.query<BackupPayload['scheduleLines'][number]>(
			'SELECT * FROM schedule_lines ORDER BY schedule_id ASC, position ASC'
		),
		scheduleLineTags: await db.query<BackupPayload['scheduleLineTags'][number]>(
			'SELECT * FROM schedule_line_tags ORDER BY line_id ASC, tag_id ASC'
		),
		transactions: await db.query<BackupPayload['transactions'][number]>(
			'SELECT * FROM transactions ORDER BY date ASC, id ASC'
		),
		transactionLines: await db.query<BackupPayload['transactionLines'][number]>(
			'SELECT * FROM transaction_lines ORDER BY transaction_id ASC, position ASC'
		),
		lineTags: await db.query<BackupPayload['lineTags'][number]>(
			'SELECT * FROM line_tags ORDER BY line_id ASC, tag_id ASC'
		),
		calendarYears: await db.query<BackupPayload['calendarYears'][number]>(
			'SELECT * FROM calendar_years ORDER BY year ASC'
		),
		calendarDays: await db.query<BackupPayload['calendarDays'][number]>(
			'SELECT * FROM calendar_days ORDER BY date ASC'
		),
		reconciliations: await db.query<BackupPayload['reconciliations'][number]>(
			'SELECT * FROM reconciliations ORDER BY date ASC, id ASC'
		)
	};
}

function assertUnique(values: string[], label: string): Set<string> {
	const set = new Set<string>();
	for (const v of values) {
		if (set.has(v)) {
			throw new AppError('VALIDATION', `Backup contains duplicate ${label}: "${v}"`);
		}
		set.add(v);
	}
	return set;
}

/**
 * STO-04: Validate format/version, IDs, references, amounts, dates, split sums, and transfer pairs.
 */
export function validateBackupPayload(raw: unknown): BackupPayload {
	if (typeof raw !== 'object' || raw === null) {
		throw new AppError('VALIDATION', 'Backup must be a JSON object');
	}
	const ver = (raw as { formatVersion?: unknown }).formatVersion;
	if (ver !== BACKUP_FORMAT_VERSION) {
		throw new AppError(
			'VALIDATION',
			`Unsupported backup formatVersion "${String(ver)}" (expected ${BACKUP_FORMAT_VERSION})`
		);
	}

	const parsed = backupSchema.safeParse(raw);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		throw new AppError(
			'VALIDATION',
			`Invalid backup structure at ${issue.path.join('.') || 'root'}: ${issue.message}`
		);
	}
	const data = parsed.data;

	if (data.settings.currency_code !== 'CNY' || data.settings.minor_unit !== '2') {
		throw new AppError(
			'VALIDATION',
			'Backup settings must specify currency_code=CNY and minor_unit=2'
		);
	}

	const accountIds = assertUnique(
		data.accounts.map((a) => a.id),
		'account ID'
	);
	assertUnique(
		data.accounts.map((a) => `${a.name_normalized}|${a.class}|${a.type}`),
		'account name/type'
	);
	for (const a of data.accounts) {
		if (!ACCOUNT_TYPES_BY_CLASS[a.class].includes(a.type)) {
			throw new AppError(
				'VALIDATION',
				`Account "${a.name}" has invalid type "${a.type}" for class "${a.class}"`
			);
		}
	}

	const categoryIds = assertUnique(
		data.categories.map((c) => c.id),
		'category ID'
	);
	assertUnique(
		data.categories.map((c) => c.name_normalized),
		'category name'
	);

	const tagIds = assertUnique(
		data.tags.map((t) => t.id),
		'tag ID'
	);
	assertUnique(
		data.tags.map((t) => t.name_normalized),
		'tag name'
	);

	const payeeIds = assertUnique(
		data.payees.map((p) => p.id),
		'payee ID'
	);
	assertUnique(
		data.payees.map((p) => p.name_normalized),
		'payee name'
	);
	for (const p of data.payees) {
		if (p.last_category_id !== null && !categoryIds.has(p.last_category_id)) {
			throw new AppError('VALIDATION', `Payee "${p.name}" references unknown category`);
		}
	}

	// Validate schedules & schedule lines
	const scheduleIds = assertUnique(
		data.schedules.map((s) => s.id),
		'schedule ID'
	);
	const schLineIds = assertUnique(
		data.scheduleLines.map((l) => l.id),
		'schedule line ID'
	);
	const linesBySchedule = new Map<string, BackupPayload['scheduleLines']>();
	for (const l of data.scheduleLines) {
		if (!scheduleIds.has(l.schedule_id)) {
			throw new AppError('VALIDATION', `Schedule line "${l.id}" references unknown schedule`);
		}
		if (l.category_id !== null && !categoryIds.has(l.category_id)) {
			throw new AppError('VALIDATION', `Schedule line "${l.id}" references unknown category`);
		}
		const list = linesBySchedule.get(l.schedule_id) ?? [];
		list.push(l);
		linesBySchedule.set(l.schedule_id, list);
	}
	for (const slt of data.scheduleLineTags) {
		if (!schLineIds.has(slt.line_id) || !tagIds.has(slt.tag_id)) {
			throw new AppError('VALIDATION', 'Schedule line tag references unknown line or tag');
		}
	}
	for (const s of data.schedules) {
		if (!accountIds.has(s.account_id)) {
			throw new AppError('VALIDATION', `Schedule "${s.id}" references unknown account`);
		}
		if (!isValidDate(s.anchor_date)) {
			throw new AppError(
				'VALIDATION',
				`Schedule "${s.id}" has invalid anchor_date "${s.anchor_date}"`
			);
		}
		if (s.end_date !== null && !isValidDate(s.end_date)) {
			throw new AppError('VALIDATION', `Schedule "${s.id}" has invalid end_date "${s.end_date}"`);
		}
		if (s.kind === 'transfer') {
			if (
				!s.to_account_id ||
				!accountIds.has(s.to_account_id) ||
				s.to_account_id === s.account_id
			) {
				throw new AppError(
					'VALIDATION',
					`Transfer schedule "${s.id}" has invalid destination account`
				);
			}
			if (s.payee_id !== null) {
				throw new AppError('VALIDATION', `Transfer schedule "${s.id}" cannot have a payee`);
			}
		} else {
			if (s.to_account_id !== null) {
				throw new AppError('VALIDATION', `Ordinary schedule "${s.id}" cannot have to_account_id`);
			}
			if (s.payee_id !== null && !payeeIds.has(s.payee_id)) {
				throw new AppError('VALIDATION', `Schedule "${s.id}" references unknown payee`);
			}
		}
		const lines = linesBySchedule.get(s.id) ?? [];
		if (lines.length === 0) {
			throw new AppError('VALIDATION', `Schedule "${s.id}" has no lines`);
		}
		const sum = lines.reduce((acc, l) => acc + l.amount, 0);
		if (sum !== s.amount) {
			throw new AppError(
				'VALIDATION',
				`Schedule "${s.id}" lines sum to ${sum}, expected ${s.amount}`
			);
		}
	}

	// Validate transactions, lines, tags, split sums, and transfer pairs
	const txnIds = assertUnique(
		data.transactions.map((t) => t.id),
		'transaction ID'
	);
	const txnLineIds = assertUnique(
		data.transactionLines.map((l) => l.id),
		'transaction line ID'
	);

	const linesByTxn = new Map<string, BackupPayload['transactionLines']>();
	for (const l of data.transactionLines) {
		if (!txnIds.has(l.transaction_id)) {
			throw new AppError('VALIDATION', `Transaction line "${l.id}" references unknown transaction`);
		}
		if (l.category_id !== null && !categoryIds.has(l.category_id)) {
			throw new AppError('VALIDATION', `Transaction line "${l.id}" references unknown category`);
		}
		const list = linesByTxn.get(l.transaction_id) ?? [];
		list.push(l);
		linesByTxn.set(l.transaction_id, list);
	}

	const tagsByLine = new Map<string, string[]>();
	for (const lt of data.lineTags) {
		if (!txnLineIds.has(lt.line_id) || !tagIds.has(lt.tag_id)) {
			throw new AppError('VALIDATION', 'Line tag references unknown line or tag');
		}
		const list = tagsByLine.get(lt.line_id) ?? [];
		list.push(lt.tag_id);
		tagsByLine.set(lt.line_id, list);
	}

	const openingsByAccount = new Set<string>();
	const transfersById = new Map<string, BackupPayload['transactions']>();

	for (const t of data.transactions) {
		if (!accountIds.has(t.account_id)) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" references unknown account`);
		}
		if (!isValidDate(t.date)) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" has invalid date "${t.date}"`);
		}
		if (t.payee_id !== null && !payeeIds.has(t.payee_id)) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" references unknown payee`);
		}
		if (t.kind !== 'ordinary' && t.payee_id !== null) {
			throw new AppError('VALIDATION', `Non-ordinary transaction "${t.id}" cannot have a payee`);
		}
		if ((t.schedule_id === null) !== (t.schedule_occurrence === null)) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" has mismatched schedule linkage`);
		}
		if (t.schedule_id !== null && !scheduleIds.has(t.schedule_id)) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" references unknown schedule`);
		}

		const lines = linesByTxn.get(t.id) ?? [];
		if (lines.length === 0) {
			throw new AppError('VALIDATION', `Transaction "${t.id}" has no lines`);
		}
		const sum = lines.reduce((acc, l) => acc + l.amount, 0);
		if (sum !== t.amount) {
			throw new AppError(
				'VALIDATION',
				`Transaction "${t.id}" split lines sum to ${sum}, expected ${t.amount}`
			);
		}

		if (t.kind !== 'ordinary') {
			if (lines.length !== 1) {
				throw new AppError('VALIDATION', `Non-ordinary transaction "${t.id}" cannot be split`);
			}
			if (lines[0].category_id !== null) {
				throw new AppError(
					'VALIDATION',
					`Non-ordinary transaction "${t.id}" cannot have a category`
				);
			}
		}

		if (t.kind === 'opening_balance') {
			if (openingsByAccount.has(t.account_id)) {
				throw new AppError('VALIDATION', `Account "${t.account_id}" has multiple opening balances`);
			}
			openingsByAccount.add(t.account_id);
			if ((tagsByLine.get(lines[0].id) ?? []).length > 0) {
				throw new AppError('VALIDATION', `Opening balance "${t.id}" cannot have tags`);
			}
		}

		if (t.kind === 'adjustment') {
			if ((tagsByLine.get(lines[0].id) ?? []).length > 0) {
				throw new AppError('VALIDATION', `Adjustment "${t.id}" cannot have tags`);
			}
		}

		if (t.kind === 'transfer') {
			if (!t.transfer_id) {
				throw new AppError('VALIDATION', `Transfer "${t.id}" is missing transfer_id`);
			}
			const list = transfersById.get(t.transfer_id) ?? [];
			list.push(t);
			transfersById.set(t.transfer_id, list);
		} else if (t.transfer_id !== null) {
			throw new AppError(
				'VALIDATION',
				`Non-transfer transaction "${t.id}" cannot have transfer_id`
			);
		}
	}

	// Transfer pair invariants (PRD §7, acceptance check 14)
	for (const [transferId, sides] of transfersById) {
		if (sides.length !== 2) {
			throw new AppError(
				'VALIDATION',
				`Transfer "${transferId}" must have exactly 2 linked sides (found ${sides.length})`
			);
		}
		const [a, b] = sides;
		if (a.account_id === b.account_id) {
			throw new AppError(
				'VALIDATION',
				`Transfer "${transferId}" sides must be in different accounts`
			);
		}
		if (a.amount === 0 || b.amount === 0 || a.amount + b.amount !== 0) {
			throw new AppError(
				'VALIDATION',
				`Transfer "${transferId}" sides must have opposite nonzero amounts summing to zero`
			);
		}
		if (a.date !== b.date) {
			throw new AppError('VALIDATION', `Transfer "${transferId}" sides must have the same date`);
		}
		if (a.notes !== b.notes) {
			throw new AppError('VALIDATION', `Transfer "${transferId}" sides must have mirrored notes`);
		}
		const tagsA = [...(tagsByLine.get(linesByTxn.get(a.id)![0].id) ?? [])].sort().join(',');
		const tagsB = [...(tagsByLine.get(linesByTxn.get(b.id)![0].id) ?? [])].sort().join(',');
		if (tagsA !== tagsB) {
			throw new AppError('VALIDATION', `Transfer "${transferId}" sides must have mirrored tags`);
		}
	}

	// Validate calendar & reconciliations
	assertUnique(
		data.calendarYears.map((y) => String(y.year)),
		'calendar year'
	);
	assertUnique(
		data.calendarDays.map((d) => d.date),
		'calendar date'
	);
	for (const d of data.calendarDays) {
		if (!isValidDate(d.date)) {
			throw new AppError('VALIDATION', `Invalid calendar date "${d.date}"`);
		}
	}

	assertUnique(
		data.reconciliations.map((r) => r.id),
		'reconciliation ID'
	);
	for (const r of data.reconciliations) {
		if (!accountIds.has(r.account_id)) {
			throw new AppError('VALIDATION', `Reconciliation "${r.id}" references unknown account`);
		}
		if (!isValidDate(r.date)) {
			throw new AppError('VALIDATION', `Reconciliation "${r.id}" has invalid date "${r.date}"`);
		}
		if (r.adjustment_transaction_id !== null && !txnIds.has(r.adjustment_transaction_id)) {
			throw new AppError(
				'VALIDATION',
				`Reconciliation "${r.id}" references unknown adjustment transaction`
			);
		}
	}

	return data;
}

/**
 * STO-04 & STO-05: Validate backup, take a safety backup of the current dataset,
 * and atomically replace all data. On any validation or persistence error, the prior
 * dataset remains completely untouched.
 */
export async function restoreDataset(
	db: DbClient,
	rawPayload: unknown,
	options?: { safetyBackupDir?: string; now?: Date }
): Promise<RestoreResult> {
	const data = validateBackupPayload(rawPayload);
	const now = options?.now ?? new Date();

	// Take a recoverable safety backup before modifying anything (STO-05).
	let safetyBackupPath: string | null = null;
	const backupDir =
		options?.safetyBackupDir ??
		process.env.BACKUP_DIR ??
		(db.sqlitePath && db.sqlitePath !== ':memory:'
			? path.join(path.dirname(db.sqlitePath), 'backups')
			: null);
	if (backupDir) {
		mkdirSync(backupDir, { recursive: true });
		const stamp = now.toISOString().replace(/[:.]/g, '-');
		safetyBackupPath = path.join(backupDir, `pre-restore-${stamp}.json`);
		const currentSnapshot = await exportDataset(db, now);
		writeFileSync(safetyBackupPath, JSON.stringify(currentSnapshot, null, 2), 'utf8');
	}

	await db.transaction(async (tx) => {
		// Delete in FK-safe order
		for (const table of [
			'reconciliations',
			'line_tags',
			'transaction_lines',
			'transactions',
			'schedule_line_tags',
			'schedule_lines',
			'schedules',
			'calendar_days',
			'calendar_years',
			'payees',
			'tags',
			'categories',
			'accounts',
			'idempotency_keys',
			'settings'
		]) {
			await tx.execute(`DELETE FROM ${table}`);
		}

		for (const [k, v] of Object.entries(data.settings)) {
			await tx.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [k, v]);
		}

		for (const a of data.accounts) {
			await tx.execute(
				`INSERT INTO accounts (id, name, name_normalized, class, type, notes, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				[
					a.id,
					a.name,
					a.name_normalized,
					a.class,
					a.type,
					a.notes ?? null,
					a.archived,
					a.created_at,
					a.updated_at
				]
			);
		}

		for (const c of data.categories) {
			await tx.execute(
				`INSERT INTO categories (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				[c.id, c.name, c.name_normalized, c.archived, c.created_at, c.updated_at]
			);
		}

		for (const t of data.tags) {
			await tx.execute(
				`INSERT INTO tags (id, name, name_normalized, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				[t.id, t.name, t.name_normalized, t.archived, t.created_at, t.updated_at]
			);
		}

		for (const p of data.payees) {
			await tx.execute(
				`INSERT INTO payees (id, name, name_normalized, last_category_id, archived, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				[
					p.id,
					p.name,
					p.name_normalized,
					p.last_category_id,
					p.archived,
					p.created_at,
					p.updated_at
				]
			);
		}

		for (const s of data.schedules) {
			await tx.execute(
				`INSERT INTO schedules
				 (id, kind, account_id, to_account_id, payee_id, amount, notes, frequency, interval,
				  anchor_date, end_date, end_after_count, working_day_rule, next_occurrence, active, version,
				  created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				[
					s.id,
					s.kind,
					s.account_id,
					s.to_account_id,
					s.payee_id,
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
					s.version,
					s.created_at,
					s.updated_at
				]
			);
		}

		for (const l of data.scheduleLines) {
			await tx.execute(
				`INSERT INTO schedule_lines (id, schedule_id, position, amount, category_id, memo)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				[l.id, l.schedule_id, l.position, l.amount, l.category_id, l.memo]
			);
		}

		for (const slt of data.scheduleLineTags) {
			await tx.execute('INSERT INTO schedule_line_tags (line_id, tag_id) VALUES (?, ?)', [
				slt.line_id,
				slt.tag_id
			]);
		}

		for (const t of data.transactions) {
			await tx.execute(
				`INSERT INTO transactions
				 (id, account_id, date, amount, kind, payee_id, notes, cleared, transfer_id, schedule_id, schedule_occurrence, version, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				[
					t.id,
					t.account_id,
					t.date,
					t.amount,
					t.kind,
					t.payee_id,
					t.notes,
					t.cleared,
					t.transfer_id,
					t.schedule_id,
					t.schedule_occurrence,
					t.version,
					t.created_at,
					t.updated_at
				]
			);
		}

		for (const l of data.transactionLines) {
			await tx.execute(
				`INSERT INTO transaction_lines (id, transaction_id, position, amount, category_id, memo)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				[l.id, l.transaction_id, l.position, l.amount, l.category_id, l.memo]
			);
		}

		for (const lt of data.lineTags) {
			await tx.execute('INSERT INTO line_tags (line_id, tag_id) VALUES (?, ?)', [
				lt.line_id,
				lt.tag_id
			]);
		}

		for (const y of data.calendarYears) {
			await tx.execute(
				'INSERT INTO calendar_years (year, source, note, updated_at) VALUES (?, ?, ?, ?)',
				[y.year, y.source, y.note, y.updated_at]
			);
		}

		for (const d of data.calendarDays) {
			await tx.execute(
				'INSERT INTO calendar_days (date, day_type, name, source, updated_at) VALUES (?, ?, ?, ?, ?)',
				[d.date, d.day_type, d.name, d.source, d.updated_at]
			);
		}

		for (const r of data.reconciliations) {
			await tx.execute(
				`INSERT INTO reconciliations (id, account_id, date, confirmed_balance, adjustment_transaction_id, created_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				[r.id, r.account_id, r.date, r.confirmed_balance, r.adjustment_transaction_id, r.created_at]
			);
		}
	});

	return {
		safetyBackupPath,
		counts: {
			accounts: data.accounts.length,
			categories: data.categories.length,
			tags: data.tags.length,
			payees: data.payees.length,
			transactions: data.transactions.length,
			transactionLines: data.transactionLines.length,
			schedules: data.schedules.length,
			reconciliations: data.reconciliations.length,
			calendarDays: data.calendarDays.length
		}
	};
}
