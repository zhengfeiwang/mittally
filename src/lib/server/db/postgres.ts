import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool, types, type PoolClient } from 'pg';
import { toPgPlaceholders, type DbClient } from './client.ts';

// Parse PostgreSQL INT8 / BIGINT (OID 20) as JS Number (safe up to 9e15 fen ≈ ¥90 trillion).
types.setTypeParser(20, (val: string) => Number(val));

function resolvePgMigrationsDir(): string {
	if (process.env.PG_MIGRATIONS_DIR) {
		return path.resolve(process.env.PG_MIGRATIONS_DIR);
	}
	if (process.env.MIGRATIONS_DIR) {
		return path.resolve(process.env.MIGRATIONS_DIR, 'pg');
	}
	return path.resolve(process.cwd(), 'migrations', 'pg');
}

function shouldUseSsl(connectionString: string): boolean | { rejectUnauthorized: boolean } {
	if (process.env.DATABASE_SSL === 'false') return false;
	if (process.env.DATABASE_SSL === 'true') return { rejectUnauthorized: false };
	if (connectionString.includes('sslmode=disable')) return false;
	if (
		connectionString.includes('sslmode=require') ||
		connectionString.includes('.postgres.database.azure.com')
	) {
		return { rejectUnauthorized: false };
	}
	return false;
}

function wrapPgClient(conn: Pool | PoolClient, txDepth = 0): DbClient {
	const db: DbClient = {
		dialect: 'postgres',

		async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
			const res = await conn.query(toPgPlaceholders(sql), params);
			return res.rows as T[];
		},

		async queryOne<T = Record<string, unknown>>(
			sql: string,
			params: unknown[] = []
		): Promise<T | undefined> {
			const res = await conn.query(toPgPlaceholders(sql), params);
			return (res.rows[0] as T | undefined) ?? undefined;
		},

		async execute(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
			const res = await conn.query(toPgPlaceholders(sql), params);
			return { rowCount: res.rowCount ?? 0 };
		},

		async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
			if (txDepth > 0) {
				const spName = `sp_${txDepth}`;
				await conn.query(`SAVEPOINT ${spName}`);
				try {
					const result = await fn(wrapPgClient(conn, txDepth + 1));
					await conn.query(`RELEASE SAVEPOINT ${spName}`);
					return result;
				} catch (err) {
					await conn.query(`ROLLBACK TO SAVEPOINT ${spName}`);
					await conn.query(`RELEASE SAVEPOINT ${spName}`);
					throw err;
				}
			}

			const pool = conn as Pool;
			const client = await pool.connect();
			try {
				await client.query('BEGIN');
				const result = await fn(wrapPgClient(client, 1));
				await client.query('COMMIT');
				return result;
			} catch (err) {
				await client.query('ROLLBACK');
				throw err;
			} finally {
				client.release();
			}
		},

		async close(): Promise<void> {
			if (txDepth === 0) {
				await (conn as Pool).end();
			}
		}
	};

	return db;
}

export async function applyPgMigrations(
	db: DbClient,
	migrationsDir = resolvePgMigrationsDir()
): Promise<void> {
	await db.execute(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			applied_at TEXT NOT NULL
		)
	`);

	const appliedRows = await db.query<{ version: number }>('SELECT version FROM schema_migrations');
	const applied = new Set(appliedRows.map((r) => r.version));

	const files = readdirSync(migrationsDir)
		.filter((name) => name.endsWith('.sql'))
		.map((name) => {
			const match = /^(\d+)_/.exec(name);
			if (!match) {
				throw new Error(`Invalid migration filename (expected NNNN_name.sql): ${name}`);
			}
			return { version: Number(match[1]), name, fullPath: path.join(migrationsDir, name) };
		})
		.sort((a, b) => a.version - b.version);

	for (const file of files) {
		if (applied.has(file.version)) continue;
		const sql = readFileSync(file.fullPath, 'utf8');
		await db.transaction(async (tx) => {
			await tx.execute(sql);
			await tx.execute(
				'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
				[file.version, file.name, new Date().toISOString()]
			);
		});
	}
}

export async function createPostgresClient(connectionString: string): Promise<DbClient> {
	const pool = new Pool({
		connectionString,
		ssl: shouldUseSsl(connectionString),
		max: Number(process.env.DATABASE_POOL_MAX ?? 10)
	});
	const db = wrapPgClient(pool, 0);
	await applyPgMigrations(db);
	return db;
}
