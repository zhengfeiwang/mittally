import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openRawSqlite } from '$lib/server/db/connection';
import { applyMigrations } from '$lib/server/db/migrate';

let dir: string;
let db: Database.Database;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-test-'));
	db = openRawSqlite(path.join(dir, 'test.sqlite'));
});

afterEach(() => {
	db.close();
	rmSync(dir, { recursive: true, force: true });
});

function tableNames(): string[] {
	return (
		db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
			name: string;
		}[]
	).map((row) => row.name);
}

function insertAccount(
	name: string,
	id: string,
	accountClass: 'cash' | 'credit' = 'cash',
	type = 'debit_card'
): void {
	const now = new Date().toISOString();
	db.prepare(
		`INSERT INTO accounts (id, name, name_normalized, class, type, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`
	).run(id, name, name.toLowerCase(), accountClass, type, now, now);
}

describe('migration runner', () => {
	it('applies 0001_init to a fresh database', () => {
		expect(tableNames()).toEqual([
			'accounts',
			'app_settings',
			'calendar_days',
			'calendar_years',
			'categories',
			'idempotency_keys',
			'line_tags',
			'payees',
			'reconciliations',
			'schedule_line_tags',
			'schedule_lines',
			'schedules',
			'schema_migrations',
			'sessions',
			'settings',
			'tags',
			'transaction_lines',
			'transactions'
		]);
		const settings = new Map(
			(db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map(
				(row) => [row.key, row.value]
			)
		);
		expect(settings.get('currency_code')).toBe('CNY');
		expect(settings.get('minor_unit')).toBe('2');
		expect(
			db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all()
		).toEqual([
			{ version: 1, name: '0001_init.sql' },
			{ version: 2, name: '0002_account_unique_by_class_type.sql' },
			{ version: 3, name: '0003_account_notes.sql' },
			{ version: 4, name: '0004_auth.sql' },
			{ version: 5, name: '0005_perf_indexes.sql' }
		]);
	});

	it('is idempotent when run again', () => {
		insertAccount('Checking', 'acc-1');
		expect(() => applyMigrations(db)).not.toThrow();
		expect(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toEqual({ n: 5 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 1 });
	});

	it('enables WAL mode, foreign keys, busy_timeout, and synchronous=NORMAL', () => {
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
		expect(db.pragma('synchronous', { simple: true })).toBe(1);
	});
});

describe('SQL constraints', () => {
	it('enforces unique (name_normalized, class, type) on accounts while allowing same name across different types', () => {
		insertAccount('CMB', 'acc-1', 'cash', 'debit_card');
		// Same name + same class + same type is rejected (case-insensitively)
		expect(() => insertAccount('cmb', 'acc-2', 'cash', 'debit_card')).toThrow(/UNIQUE/);
		// Same bank name for a credit card or savings account is allowed
		expect(() => insertAccount('CMB', 'acc-3', 'credit', 'credit_card')).not.toThrow();
		expect(() => insertAccount('CMB', 'acc-4', 'cash', 'savings')).not.toThrow();
	});

	it('enforces valid class/type pairs on accounts', () => {
		expect(() => insertAccount('Wallet', 'acc-1', 'cash', 'wallet')).not.toThrow();
		expect(() => insertAccount('Alipay', 'acc-2', 'cash', 'digital_wallet')).not.toThrow();
		expect(() => insertAccount('Visa', 'acc-3', 'credit', 'credit_card')).not.toThrow();
		expect(() => insertAccount('BadCash', 'acc-4', 'cash', 'credit_card')).toThrow(/CHECK/);
		expect(() => insertAccount('BadCredit', 'acc-5', 'credit', 'wallet')).toThrow(/CHECK/);
	});

	it('enforces transaction kind, transfer_id, and cleared constraints', () => {
		insertAccount('Checking', 'acc-1');
		const insert = db.prepare(
			`INSERT INTO transactions (id, account_id, date, amount, kind, transfer_id, cleared, created_at, updated_at)
			 VALUES (?, 'acc-1', '2026-08-05', 100, ?, ?, ?, '2026-08-05T00:00:00Z', '2026-08-05T00:00:00Z')`
		);
		expect(() => insert.run('txn-bad-kind', 'bogus', null, 'uncleared')).toThrow(/CHECK/);
		expect(() => insert.run('txn-bad-cleared', 'ordinary', null, 'pending')).toThrow(/CHECK/);
		expect(() => insert.run('txn-trf-no-id', 'transfer', null, 'uncleared')).toThrow(/CHECK/);
		expect(() => insert.run('txn-ord-trf-id', 'ordinary', 'trf-1', 'uncleared')).toThrow(/CHECK/);
		expect(() => insert.run('txn-1', 'ordinary', null, 'uncleared')).not.toThrow();
		expect(() => insert.run('txn-2', 'transfer', 'trf-1', 'cleared')).not.toThrow();
		expect(() => insert.run('txn-3', 'opening_balance', null, 'reconciled')).not.toThrow();
		expect(() => insert.run('txn-4', 'adjustment', null, 'reconciled')).not.toThrow();
	});

	it('enforces foreign keys on transactions and cascades lines + line_tags on delete', () => {
		expect(() =>
			db
				.prepare(
					`INSERT INTO transactions (id, account_id, date, amount, kind, created_at, updated_at)
					 VALUES ('txn-1', 'missing-account', '2026-08-05', 100, 'ordinary', 't', 't')`
				)
				.run()
		).toThrow(/FOREIGN KEY/);

		insertAccount('Checking', 'acc-1');
		db.prepare(
			`INSERT INTO tags (id, name, name_normalized, created_at, updated_at)
			 VALUES ('tag-1', 'Trip', 'trip', 't', 't')`
		).run();
		db.prepare(
			`INSERT INTO transactions (id, account_id, date, amount, kind, created_at, updated_at)
			 VALUES ('txn-1', 'acc-1', '2026-08-05', -100, 'ordinary', 't', 't')`
		).run();
		db.prepare(
			`INSERT INTO transaction_lines (id, transaction_id, position, amount)
			 VALUES ('line-1', 'txn-1', 0, -100)`
		).run();
		db.prepare(`INSERT INTO line_tags (line_id, tag_id) VALUES ('line-1', 'tag-1')`).run();

		db.prepare(`DELETE FROM transactions WHERE id = 'txn-1'`).run();
		expect(db.prepare('SELECT COUNT(*) AS n FROM transaction_lines').get()).toEqual({ n: 0 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM line_tags').get()).toEqual({ n: 0 });
	});

	it('prevents duplicate schedule approvals for the same occurrence and account', () => {
		insertAccount('Checking', 'acc-1');
		db.prepare(
			`INSERT INTO schedules (id, kind, account_id, amount, frequency, anchor_date, created_at, updated_at)
			 VALUES ('sch-1', 'ordinary', 'acc-1', -300000, 'monthly', '2026-10-01', 't', 't')`
		).run();
		const insert = db.prepare(
			`INSERT INTO transactions
			 (id, account_id, date, amount, kind, schedule_id, schedule_occurrence, created_at, updated_at)
			 VALUES (?, 'acc-1', '2026-10-08', -300000, 'ordinary', 'sch-1', 0, 't', 't')`
		);
		expect(() => insert.run('txn-1')).not.toThrow();
		expect(() => insert.run('txn-2')).toThrow(/UNIQUE/);
	});
});
