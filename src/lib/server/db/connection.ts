import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DbClient } from './client.ts';
import { applyMigrations } from './migrate.ts';
import { createPostgresClient } from './postgres.ts';
import { createSqliteClient } from './sqlite.ts';

const DEFAULT_DB_PATH = 'data/dev.sqlite';

export function getDatabaseUrl(): string | null {
	const url = process.env.DATABASE_URL?.trim();
	return url ? url : null;
}

export function getDbPath(): string {
	return process.env.DATABASE_PATH ?? DEFAULT_DB_PATH;
}

export function isDemoDatabase(): boolean {
	if (getDatabaseUrl()) return false;
	return getDbPath() === DEFAULT_DB_PATH;
}

export function openRawSqlite(dbPath: string): Database.Database {
	if (dbPath !== ':memory:') {
		mkdirSync(path.dirname(dbPath), { recursive: true });
	}
	const raw = new Database(dbPath);
	raw.pragma('journal_mode = WAL');
	raw.pragma('synchronous = NORMAL');
	raw.pragma('busy_timeout = 5000');
	raw.pragma('foreign_keys = ON');
	applyMigrations(raw);
	return raw;
}

export function openDatabase(dbPath: string): DbClient {
	return createSqliteClient(openRawSqlite(dbPath));
}

let instancePromise: Promise<DbClient> | undefined;
let shutdownHookRegistered = false;

export async function closeDb(): Promise<void> {
	const current = instancePromise;
	instancePromise = undefined;
	if (!current) return;
	const db = await current;
	await db.close();
}

export function getDb(): Promise<DbClient> {
	if (!instancePromise) {
		const url = getDatabaseUrl();
		instancePromise = url ? createPostgresClient(url) : Promise.resolve(openDatabase(getDbPath()));
		if (!shutdownHookRegistered) {
			shutdownHookRegistered = true;
			// @sveltejs/adapter-node emits 'sveltekit:shutdown' after draining HTTP requests on SIGTERM/SIGINT.
			(process as NodeJS.EventEmitter).once('sveltekit:shutdown', () => {
				void closeDb();
			});
		}
	}
	return instancePromise;
}

export type { DbClient } from './client.ts';
