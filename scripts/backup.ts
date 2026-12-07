import {
	createReadStream,
	createWriteStream,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync
} from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { getDatabaseUrl, getDbPath, openRawSqlite } from '../src/lib/server/db/connection.ts';

const KEEP_DAILY = 14;
const KEEP_WEEKLY = 8;

function formatTimestamp(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return (
		[date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())].join('-') +
		`-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
	);
}

function isoWeekKey(date: Date): string {
	const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	const dayNum = d.getUTCDay() || 7;
	d.setUTCDate(d.getUTCDate() + 4 - dayNum);
	const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
	const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
	return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function pruneBackups(backupDir: string): number {
	const files = readdirSync(backupDir)
		.filter((name) => name.startsWith('mittally-') && name.endsWith('.sqlite.gz'))
		.map((name) => {
			const fullPath = path.join(backupDir, name);
			const st = statSync(fullPath);
			return { name, fullPath, mtime: st.mtime };
		})
		.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

	const keep = new Set<string>();
	const dailyDays = new Set<string>();
	const weeklyKeys = new Set<string>();

	for (const f of files) {
		const dayKey = f.mtime.toISOString().slice(0, 10);
		if (dailyDays.size < KEEP_DAILY && !dailyDays.has(dayKey)) {
			dailyDays.add(dayKey);
			keep.add(f.name);
			continue;
		}
		const weekKey = isoWeekKey(f.mtime);
		if (weeklyKeys.size < KEEP_WEEKLY && !weeklyKeys.has(weekKey)) {
			weeklyKeys.add(weekKey);
			keep.add(f.name);
		}
	}

	let removed = 0;
	for (const f of files) {
		if (!keep.has(f.name)) {
			rmSync(f.fullPath, { force: true });
			removed++;
		}
	}
	return removed;
}

async function uploadToAzureBlob(sasContainerUrl: string, filePath: string): Promise<void> {
	const url = new URL(sasContainerUrl);
	const fileName = path.basename(filePath);
	url.pathname = `${url.pathname.replace(/\/$/, '')}/${fileName}`;
	const body = readFileSync(filePath);

	const res = await fetch(url.toString(), {
		method: 'PUT',
		headers: {
			'x-ms-blob-type': 'BlockBlob',
			'Content-Type': 'application/gzip',
			'Content-Length': String(body.byteLength)
		},
		body
	});
	if (!res.ok) {
		throw new Error(`Azure Blob upload failed (${res.status} ${res.statusText})`);
	}
}

async function main(): Promise<void> {
	if (getDatabaseUrl()) {
		console.log(
			'DATABASE_URL is set (PostgreSQL mode). This script backs up local SQLite files only.\n' +
				'For PostgreSQL, use `pg_dump` or Azure Database for PostgreSQL managed automated backups / Point-in-Time Restore (PITR).'
		);
		return;
	}

	const dbPath = getDbPath();
	if (dbPath === ':memory:') {
		throw new Error('Cannot back up an in-memory database.');
	}

	const backupDir = path.resolve(process.env.BACKUP_DIR ?? path.join('data', 'backups'));
	mkdirSync(backupDir, { recursive: true });

	const stamp = formatTimestamp(new Date());
	const rawSnapshot = path.join(backupDir, `mittally-${stamp}.sqlite`);
	const gzSnapshot = `${rawSnapshot}.gz`;

	const raw = openRawSqlite(dbPath);
	try {
		await raw.backup(rawSnapshot);
	} finally {
		raw.close();
	}

	try {
		await pipeline(
			createReadStream(rawSnapshot),
			createGzip({ level: 9 }),
			createWriteStream(gzSnapshot)
		);
	} finally {
		rmSync(rawSnapshot, { force: true });
	}

	const bytes = statSync(gzSnapshot).size;
	console.log(`Backup created: ${gzSnapshot} (${bytes} bytes)`);

	const sasUrl = process.env.AZURE_BACKUP_SAS_URL?.trim();
	if (sasUrl) {
		await uploadToAzureBlob(sasUrl, gzSnapshot);
		console.log(`Uploaded to Azure Blob Storage: ${path.basename(gzSnapshot)}`);
	}

	const pruned = pruneBackups(backupDir);
	if (pruned > 0) {
		console.log(`Pruned ${pruned} expired local backup(s).`);
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
