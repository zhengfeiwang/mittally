import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { applyMigrations } from './migrate.ts';

const DEFAULT_DB_PATH = 'data/dev.sqlite';

export function getDbPath(): string {
	return process.env.DATABASE_PATH ?? DEFAULT_DB_PATH;
}

export function isDemoDatabase(): boolean {
	return getDbPath() === DEFAULT_DB_PATH;
}

export function openDatabase(dbPath: string): Database.Database {
	if (dbPath !== ':memory:') {
		mkdirSync(path.dirname(dbPath), { recursive: true });
	}
	const db = new Database(dbPath);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	applyMigrations(db);
	return db;
}

let instance: Database.Database | undefined;

export function getDb(): Database.Database {
	instance ??= openDatabase(getDbPath());
	return instance;
}
