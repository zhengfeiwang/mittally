import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { Cookie: 'mittally_locale=en' } });

test('M3 end-to-end: reconcile account with adjustment, inspect Reports, and drill down', async ({
	page
}) => {
	// 1. Create an account with opening 1,000.00
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	const addBtn = page.getByRole('button', { name: '+ Add account' });
	if (await addBtn.isVisible()) await addBtn.click();
	await page.getByLabel('Account name').fill('Reconcile Bank');
	await page.getByLabel('Opening balance (CNY)').fill('1000.00');
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('cell', { name: 'Reconcile Bank', exact: true })).toBeVisible();

	// 2. Record a -200.00 purchase on Reconcile Bank
	await page.goto('/', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: '+ Add transaction' }).click();
	const entryForm = page.getByRole('region', { name: 'Record transaction' });
	await entryForm.getByLabel('Account').click();
	await entryForm.getByRole('option', { name: 'Reconcile Bank', exact: true }).click();
	await entryForm.getByLabel('Amount (CNY)').fill('200.00');
	await entryForm.getByLabel('Payee').fill('Utility Co');
	await entryForm.getByRole('button', { name: 'Record transaction' }).click();
	await expect(page.getByRole('cell', { name: 'Utility Co', exact: true })).toBeVisible();

	// 3. Reconcile Reconcile Bank: clear through today -> cleared balance 800.00 -> enter actual 790.00 -> post -10.00 adjustment
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	const row = page.getByRole('row', { name: /Reconcile Bank/ });
	await row.getByRole('button', { name: 'Reconcile' }).click();

	await page.getByRole('button', { name: 'Mark all entries through today as cleared' }).click();
	await expect(page.getByText('Is your current balance ¥800.00?')).toBeVisible();

	await page.getByRole('button', { name: 'No — enter actual balance' }).click();
	await page.getByLabel('Actual balance (CNY)').fill('790.00');
	await page.getByRole('button', { name: 'Create reconciliation adjustment & finish' }).click();
	await expect(page.getByText(/Posted adjustment of -¥10.00/)).toBeVisible();
	await expect(row.getByRole('cell', { name: '¥790.00' }).first()).toBeVisible();

	// 4. Open Reports, filter to Reconcile Bank, verify Adjustments = -10.00 and Money out = 200.00 (adjustment excluded!)
	await page.goto('/reports', { waitUntil: 'networkidle' });
	await page.getByLabel('Account').selectOption({ label: 'Reconcile Bank' });
	await page.getByRole('button', { name: 'Apply' }).click();

	await expect(page.getByTestId('report-money-out')).toHaveText('¥200.00');
	await expect(page.getByTestId('report-adjustments')).toHaveText('-¥10.00');

	// 5. Click the Uncategorized category row to drill down to Register
	await page.getByRole('link', { name: 'Uncategorized' }).click();
	await expect(page.getByRole('cell', { name: 'Utility Co', exact: true })).toBeVisible();
});
