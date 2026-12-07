import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DbClient, toPgPlaceholders } from '$lib/server/db/client';
import { openDatabase } from '$lib/server/db/connection';

describe('M8 PostgreSQL compatibility', () => {
	describe('toPgPlaceholders', () => {
		it('converts positional ? placeholders to $1, $2, ...', () => {
			expect(
				toPgPlaceholders('SELECT * FROM accounts WHERE id = ? AND class = ? AND archived = ?')
			).toBe('SELECT * FROM accounts WHERE id = $1 AND class = $2 AND archived = $3');
		});

		it('ignores ? inside single-quoted string literals and escaped single quotes', () => {
			const sql = `SELECT 'what? really?' AS q, 'it''s fine?' AS e FROM accounts WHERE name = ? AND notes = ?`;
			expect(toPgPlaceholders(sql)).toBe(
				`SELECT 'what? really?' AS q, 'it''s fine?' AS e FROM accounts WHERE name = $1 AND notes = $2`
			);
		});

		it('ignores ? inside -- line comments and /* block comments */', () => {
			const sql = [
				'SELECT * FROM transactions -- is this ? ignored?',
				'WHERE account_id = ? /* also ? ignore ? this */',
				'AND date >= ?'
			].join('\n');
			expect(toPgPlaceholders(sql)).toBe(
				[
					'SELECT * FROM transactions -- is this ? ignored?',
					'WHERE account_id = $1 /* also ? ignore ? this */',
					'AND date >= $2'
				].join('\n')
			);
		});
	});

	describe('migrations/pg/0001_init.sql', () => {
		const pgMigrationPath = path.resolve('migrations/pg/0001_init.sql');

		it('exists, is non-empty, contains all 17 core tables, and avoids SQLite-only syntax', () => {
			expect(existsSync(pgMigrationPath)).toBe(true);
			const sql = readFileSync(pgMigrationPath, 'utf8');
			expect(sql.trim().length).toBeGreaterThan(0);

			const requiredTables = [
				'settings',
				'accounts',
				'categories',
				'tags',
				'payees',
				'schedules',
				'schedule_lines',
				'schedule_line_tags',
				'transactions',
				'transaction_lines',
				'line_tags',
				'calendar_years',
				'calendar_days',
				'reconciliations',
				'idempotency_keys',
				'app_settings',
				'sessions'
			];

			for (const table of requiredTables) {
				expect(sql).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`, 'i'));
			}

			expect(sql).not.toMatch(/INSERT OR IGNORE/i);
			expect(sql).not.toMatch(/\bPRAGMA\b/i);
			expect(sql).not.toMatch(/\bAUTOINCREMENT\b/i);
		});
	});

	describe('nested DbClient.transaction savepoints', () => {
		let dir: string;
		let db: DbClient;

		beforeEach(() => {
			dir = mkdtempSync(path.join(tmpdir(), 'mittally-m8-'));
			db = openDatabase(path.join(dir, 'test.sqlite'));
		});

		afterEach(async () => {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});

		it('rolls back only the inner savepoint when caught by the outer transaction', async () => {
			await db.transaction(async (outer) => {
				await outer.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [
					'outer_before',
					'1'
				]);

				await expect(
					outer.transaction(async (inner) => {
						await inner.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [
							'inner_rolled_back',
							'2'
						]);
						throw new Error('inner failure');
					})
				).rejects.toThrow('inner failure');

				await outer.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [
					'outer_after',
					'3'
				]);
			});

			const rows = await db.query<{ key: string; value: string }>(
				`SELECT key, value FROM settings WHERE key IN ('outer_before', 'inner_rolled_back', 'outer_after') ORDER BY key`
			);
			expect(rows).toEqual([
				{ key: 'outer_after', value: '3' },
				{ key: 'outer_before', value: '1' }
			]);
		});

		it('rolls back both outer and released inner savepoint when the outer transaction throws', async () => {
			await expect(
				db.transaction(async (outer) => {
					await outer.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [
						'outer_key',
						'1'
					]);
					await outer.transaction(async (inner) => {
						await inner.execute('INSERT INTO settings (key, value) VALUES (?, ?)', [
							'inner_key',
							'2'
						]);
					});
					throw new Error('outer failure');
				})
			).rejects.toThrow('outer failure');

			const rows = await db.query<{ key: string }>(
				`SELECT key FROM settings WHERE key IN ('outer_key', 'inner_key')`
			);
			expect(rows).toEqual([]);
		});
	});
});
