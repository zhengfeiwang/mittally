import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const e2eDbDir = mkdtempSync(path.join(tmpdir(), 'mittally-e2e-'));
const e2eDbPath = path.join(e2eDbDir, 'e2e.sqlite');

export default defineConfig({
	testDir: 'tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: 'list',
	use: {
		baseURL: 'http://127.0.0.1:4173',
		trace: 'on-first-retry'
	},
	webServer: {
		command: 'pnpm dev --port 4173 --host 127.0.0.1',
		url: 'http://127.0.0.1:4173',
		reuseExistingServer: false,
		timeout: 30_000,
		env: {
			...process.env,
			DATABASE_PATH: e2eDbPath
		}
	}
});
