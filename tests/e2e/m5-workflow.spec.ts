import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { Cookie: 'mittally_locale=en' } });

test('M5 end-to-end: export JSON backup, modify data, restore via Settings UI with typed confirmation', async ({
	page,
	request
}) => {
	// 1. Export current DB state via /api/export
	const exportRes = await request.get('/api/export');
	expect(exportRes.status()).toBe(200);
	const backupJson = await exportRes.text();
	const parsed = JSON.parse(backupJson) as { formatVersion: number };
	expect(parsed.formatVersion).toBe(2);

	// 2. Create a temporary account that shouldn't exist after restoring the earlier backup
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	const addBtn = page.getByRole('button', { name: '+ Add account' });
	if (await addBtn.isVisible()) await addBtn.click();
	await page.getByLabel('Account name').fill('Temporary To Wipe');
	await page.getByLabel('Opening balance (CNY)').fill('123.45');
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('cell', { name: 'Temporary To Wipe', exact: true })).toBeVisible();

	// 3. Go to Settings -> upload exported JSON -> type RESTORE -> restore
	await page.goto('/settings', { waitUntil: 'networkidle' });
	await page.getByLabel('Backup JSON file').setInputFiles({
		name: 'mittally-backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(backupJson, 'utf8')
	});
	await page.getByLabel('Type RESTORE to confirm').fill('RESTORE');
	await page.getByRole('button', { name: 'Validate & restore backup' }).click();
	await expect(page.getByText('Backup restored successfully.')).toBeVisible();

	// 4. Verify temporary account is gone after restore
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	await expect(page.getByRole('cell', { name: 'Temporary To Wipe', exact: true })).toHaveCount(0);
});
