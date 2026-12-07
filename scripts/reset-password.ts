import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { getDatabaseUrl, getDb, getDbPath } from '../src/lib/server/db/connection.ts';
import { setOwnerPassword } from '../src/lib/server/services/auth.ts';

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	let password = process.env.NEW_PASSWORD ?? '';
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--password' && args[i + 1]) {
			password = args[i + 1];
			break;
		}
	}

	if (!password) {
		const rl = createInterface({ input: stdin, output: stdout });
		try {
			password = await rl.question('New owner password (min 8 chars): ');
			const confirm = await rl.question('Confirm new password: ');
			if (password !== confirm) {
				console.error('Passwords do not match.');
				process.exit(1);
			}
		} finally {
			rl.close();
		}
	}

	const target = getDatabaseUrl() ? 'PostgreSQL (DATABASE_URL)' : getDbPath();
	const db = await getDb();
	try {
		await setOwnerPassword(db, password);
		console.log(`Owner password updated in ${target}. All existing sessions have been revoked.`);
	} finally {
		await db.close();
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
