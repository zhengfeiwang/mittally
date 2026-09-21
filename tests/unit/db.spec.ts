import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import { applyMigrations } from '$lib/server/db/migrate';

let dir: string;
let db: Database.Database;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-test-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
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

function insertAccount(name: string, id: string): void {
	const now = new Date().toISOString();
	db.prepare(
		`INSERT INTO accounts (id, name, name_normalized, type, created_at, updated_at)
		 VALUES (?, ?, ?, 'bank', ?, ?)`
	).run(id, name, name.toLowerCase(), now, now);
}

describe('migration runner', () => {
	it('applies 0001_init to a fresh database', () => {
		expect(tableNames()).toEqual([
			'accounts',
			'categories',
			'idempotency_keys',
			'schema_migrations',
			'settings',
			'tags',
			'transaction_tags',
			'transactions'
		]);
		const settings = new Map(
			(db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map(
				(row) => [row.key, row.value]
			)
		);
		expect(settings.get('currency_code')).toBe('CNY');
		expect(settings.get('minor_unit')).toBe('2');
		expect(db.prepare('SELECT version, name FROM schema_migrations').all()).toEqual([
			{ version: 1, name: '0001_init.sql' }
		]);
	});

	it('is idempotent when run again', () => {
		insertAccount('Checking', 'acc-1');
		expect(() => applyMigrations(db)).not.toThrow();
		expect(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toEqual({ n: 1 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 1 });
	});

	it('enables WAL mode and foreign keys', () => {
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
	});
});

describe('SQL constraints', () => {
	it('enforces unique name_normalized on accounts', () => {
		insertAccount('Checking', 'acc-1');
		expect(() => insertAccount('checking', 'acc-2')).toThrow(/UNIQUE/);
		expect(() => insertAccount('Checking', 'acc-2')).toThrow(/UNIQUE/);
	});

	it('rejects unknown transaction kinds', () => {
		insertAccount('Checking', 'acc-1');
		const insert = db.prepare(
			`INSERT INTO transactions (id, account_id, date, amount, kind, created_at, updated_at)
			 VALUES (?, 'acc-1', '2026-08-05', 100, ?, '2026-08-05T00:00:00Z', '2026-08-05T00:00:00Z')`
		);
		expect(() => insert.run('txn-1', 'bogus')).toThrow(/CHECK/);
		expect(() => insert.run('txn-1', 'ordinary')).not.toThrow();
		expect(() => insert.run('txn-2', 'transfer')).not.toThrow();
		expect(() => insert.run('txn-3', 'opening_balance')).not.toThrow();
	});

	it('enforces foreign keys on transactions', () => {
		expect(() =>
			db
				.prepare(
					`INSERT INTO transactions (id, account_id, date, amount, kind, created_at, updated_at)
					 VALUES ('txn-1', 'missing-account', '2026-08-05', 100, 'ordinary', 't', 't')`
				)
				.run()
		).toThrow(/FOREIGN KEY/);
	});
});
