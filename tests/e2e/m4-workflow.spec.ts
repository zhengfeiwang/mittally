import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { Cookie: 'mittally_locale=en' } });

test('M4 end-to-end: create due schedule, see nav badge, approve, verify transaction & balance persist', async ({
	page
}) => {
	// 1. Create an account with opening balance 5,000.00
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	const addBtn = page.getByRole('button', { name: '+ Add account' });
	if (await addBtn.isVisible()) await addBtn.click();
	await page.getByLabel('Account name').fill('Schedule Bank');
	await page.getByLabel('Opening balance (CNY)').fill('5000.00');
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('cell', { name: 'Schedule Bank', exact: true })).toBeVisible();

	// 2. Create a schedule due today on Schedule Bank (-1,500.00 Rent)
	await page.goto('/schedules', { waitUntil: 'networkidle' });
	await page.getByLabel('Account').selectOption({ label: 'Schedule Bank' });
	await page.getByLabel('Amount (CNY)').fill('1500.00');
	await page.getByLabel('Payee').fill('Rent');
	await page.getByLabel('Frequency').selectOption('once');
	await page.getByRole('button', { name: 'Create schedule' }).click();

	// 3. Needs approval queue + nav badge show 1 due item
	await expect(page.getByTestId('due-badge')).toHaveText('1');
	const dueSection = page.getByRole('region', { name: /Needs approval/ });
	await expect(dueSection.getByRole('cell', { name: 'Rent' })).toBeVisible();

	// 4. Approve the due occurrence
	await dueSection.getByRole('button', { name: 'Approve', exact: true }).click();
	await expect(page.getByText('Scheduled transaction approved and recorded.')).toBeVisible();
	await expect(page.getByTestId('due-badge')).toHaveCount(0);

	// 5. Verify balance updated to 3,500.00 and persists across reload
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	const row = page.getByRole('row', { name: /Schedule Bank/ });
	await expect(row.getByRole('cell', { name: '¥3,500.00' }).first()).toBeVisible();
	await page.reload({ waitUntil: 'networkidle' });
	await expect(row.getByRole('cell', { name: '¥3,500.00' }).first()).toBeVisible();
});
