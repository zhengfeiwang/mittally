import {
	createReadStream,
	createWriteStream,
	mkdtempSync,
	readdirSync,
	rmSync,
	statSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { openDatabase } from '../src/lib/server/db/connection.ts';
import { formatFen } from '../src/lib/server/domain/money.ts';
import { listAccounts } from '../src/lib/server/services/accounts.ts';
import { exportDataset } from '../src/lib/server/services/recovery.ts';
import { getOverviewReport } from '../src/lib/server/services/reports.ts';

function resolveBackupFile(arg?: string): string {
	if (arg) return path.resolve(arg);
	const backupDir = path.resolve(process.env.BACKUP_DIR ?? path.join('data', 'backups'));
	const files = readdirSync(backupDir)
		.filter((name) => name.startsWith('mittally-') && name.endsWith('.sqlite.gz'))
		.map((name) => {
			const fullPath = path.join(backupDir, name);
			return { fullPath, mtime: statSync(fullPath).mtimeMs };
		})
		.sort((a, b) => b.mtime - a.mtime);

	if (files.length === 0) {
		throw new Error(`No .sqlite.gz backups found in ${backupDir}. Run pnpm backup first.`);
	}
	return files[0].fullPath;
}

async function main(): Promise<void> {
	const archivePath = resolveBackupFile(process.argv[2]);
	const scratchDir = mkdtempSync(path.join(tmpdir(), 'mittally-restore-drill-'));
	const restoredPath = path.join(scratchDir, 'restored.sqlite');

	try {
		if (archivePath.endsWith('.gz')) {
			await pipeline(
				createReadStream(archivePath),
				createGunzip(),
				createWriteStream(restoredPath)
			);
		} else {
			await pipeline(createReadStream(archivePath), createWriteStream(restoredPath));
		}

		const db = openDatabase(restoredPath);
		try {
			const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
			if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
				throw new Error(`SQLite integrity_check failed: ${JSON.stringify(integrity)}`);
			}

			const fkViolations = db.pragma('foreign_key_check') as unknown[];
			if (fkViolations.length > 0) {
				throw new Error(`SQLite foreign_key_check found ${fkViolations.length} violation(s)`);
			}

			const exported = exportDataset(db);
			const { accounts, combinedBalance } = listAccounts(db);
			const overview = getOverviewReport(db, {});

			console.log(`Restore drill PASSED for ${archivePath}`);
			console.log(`  Format version:   v${exported.formatVersion}`);
			console.log(
				`  Accounts:         ${accounts.length} (combined: CNY ${formatFen(combinedBalance)})`
			);
			console.log(`  Transactions:     ${exported.transactions.length}`);
			console.log(`  Tags / Payees:    ${exported.tags.length} / ${exported.payees.length}`);
			console.log(`  Ordinary net:     CNY ${formatFen(overview.activity.net)}`);
		} finally {
			db.close();
		}
	} finally {
		rmSync(scratchDir, { recursive: true, force: true });
	}
}

main().catch((err) => {
	console.error(`Restore drill FAILED: ${err instanceof Error ? err.message : err}`);
	process.exit(1);
});
