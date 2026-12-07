import type Database from 'better-sqlite3';
import type { DbClient } from './client.ts';

/**
 * Wraps a synchronous `better-sqlite3` connection in the async `DbClient` interface
 * for zero-setup local development and fast isolated unit/E2E tests.
 * Uses SAVEPOINTs for nested transactions so async service calls compose cleanly.
 */
export function createSqliteClient(raw: Database.Database): DbClient {
	let txDepth = 0;

	const client: DbClient = {
		dialect: 'sqlite',
		sqlitePath: raw.name,

		async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
			return raw.prepare(sql).all(...params) as T[];
		},

		async queryOne<T = Record<string, unknown>>(
			sql: string,
			params: unknown[] = []
		): Promise<T | undefined> {
			return raw.prepare(sql).get(...params) as T | undefined;
		},

		async execute(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
			const info = raw.prepare(sql).run(...params);
			return { rowCount: info.changes };
		},

		async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
			const isOuter = txDepth === 0;
			const spName = `sp_${txDepth}`;
			txDepth++;

			if (isOuter) {
				raw.exec('BEGIN IMMEDIATE');
			} else {
				raw.exec(`SAVEPOINT ${spName}`);
			}

			try {
				const result = await fn(client);
				if (isOuter) {
					raw.exec('COMMIT');
				} else {
					raw.exec(`RELEASE SAVEPOINT ${spName}`);
				}
				return result;
			} catch (err) {
				if (isOuter) {
					if (raw.inTransaction) raw.exec('ROLLBACK');
				} else {
					raw.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
					raw.exec(`RELEASE SAVEPOINT ${spName}`);
				}
				throw err;
			} finally {
				txDepth--;
			}
		},

		async close(): Promise<void> {
			raw.close();
		}
	};

	return client;
}
