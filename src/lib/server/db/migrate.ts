import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';

export const MIGRATIONS_DIR =
	process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../../../../migrations/', import.meta.url));

const MIGRATION_FILE = /^(\d{4})_.+\.sql$/;

export function applyMigrations(
	db: Database.Database,
	migrationsDir: string = MIGRATIONS_DIR
): void {
	db.exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			applied_at TEXT NOT NULL
		)
	`);
	const applied = new Set(
		(db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(
			(row) => row.version
		)
	);
	const files = readdirSync(migrationsDir)
		.filter((file) => MIGRATION_FILE.test(file))
		.sort();
	for (const file of files) {
		const version = Number(MIGRATION_FILE.exec(file)![1]);
		if (applied.has(version)) continue;
		const sql = readFileSync(path.join(migrationsDir, file), 'utf8');
		db.transaction(() => {
			db.exec(sql);
			db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
				version,
				file,
				new Date().toISOString()
			);
		})();
	}
}
