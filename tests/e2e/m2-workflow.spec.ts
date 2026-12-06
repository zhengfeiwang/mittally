import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { Cookie: 'mittally_locale=en' } });

test('M2 end-to-end: categories, split transaction with per-line tag, transfer, and filters', async ({
	page
}) => {
	// 1. Create two accounts: Debit Card (cash) and Visa (credit)
	await page.goto('/accounts', { waitUntil: 'networkidle' });
	await page.getByLabel('Account name').fill('Debit Card');
	await page.getByLabel('Opening balance (CNY)').fill('2000.00');
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('cell', { name: 'Debit Card', exact: true })).toBeVisible();

	await page.getByRole('radiogroup', { name: 'Account class' }).getByText('Credit').click();
	await page.getByLabel('Account name').fill('Visa');
	await page.getByLabel('Opening balance (CNY)').fill('0.00');
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('cell', { name: 'Visa' })).toBeVisible();

	// 2. Create two categories: Groceries and Household
	await page.goto('/categories', { waitUntil: 'networkidle' });
	await page.getByLabel('Category name').fill('Groceries');
	await page.getByRole('button', { name: 'Add category' }).click();
	await expect(page.getByRole('cell', { name: 'Groceries' })).toBeVisible();

	await page.getByLabel('Category name').fill('Household');
	await page.getByRole('button', { name: 'Add category' }).click();
	await expect(page.getByRole('cell', { name: 'Household' })).toBeVisible();

	// 3. Record a split transaction on Visa: -300.00 = -200 Groceries + -100 Household [Moving]
	await page.goto('/', { waitUntil: 'networkidle' });
	const entryForm = page.getByRole('region', { name: 'Record transaction' });
	await entryForm.getByLabel('Account').selectOption({ label: 'Visa' });
	await entryForm.getByLabel('Amount (CNY)').fill('300.00');
	await entryForm.getByLabel('Payee').fill('Supermarket');
	await entryForm.getByRole('button', { name: 'Split into multiple lines' }).click();

	await page.getByLabel('Line 1 Amount (CNY)').fill('200.00');
	await page
		.getByLabel('Line 1 Amount (CNY)')
		.locator('../..')
		.getByLabel('Category')
		.selectOption({ label: 'Groceries' });
	await page.getByLabel('Line 2 Amount (CNY)').fill('100.00');
	await page
		.getByLabel('Line 2 Amount (CNY)')
		.locator('../..')
		.getByLabel('Category')
		.selectOption({ label: 'Household' });
	await page.getByLabel('Line 2 new tag').fill('Moving');
	await page
		.getByLabel('Line 2 new tag')
		.locator('..')
		.getByRole('button', { name: 'Add tag' })
		.click();

	await page.getByRole('button', { name: 'Record transaction' }).click();
	await expect(page.getByRole('cell', { name: '-¥300.00' })).toBeVisible();

	// 4. Verify Moving tag total is -100.00 (only line 2, not -300.00!)
	await page.getByRole('link', { name: 'Moving' }).first().click();
	await expect(page.getByTestId('tag-money-out')).toHaveText('¥100.00');
	await expect(page.getByTestId('tag-net')).toHaveText('-¥100.00');
	await expect(page.getByTestId('tag-counts')).toHaveText('1 / 1');

	// 5. Record a 200.00 card payment transfer from Debit Card -> Visa
	await page.goto('/', { waitUntil: 'networkidle' });
	await page.getByRole('radiogroup', { name: 'Entry type' }).getByText('Transfer').click();
	await page.getByLabel('From account').selectOption({ label: 'Debit Card' });
	await page.getByLabel('To account').selectOption({ label: 'Visa' });
	await page.getByLabel('Amount (CNY)').fill('200.00');
	await page.getByRole('button', { name: 'Record transfer' }).click();
	await expect(page.getByText('Transfer recorded.')).toBeVisible();

	// Verify balances on Accounts: Debit Card = 1,800.00, Visa = Owed ¥100.00
	await page.goto('/accounts');
	await expect(page.getByRole('cell', { name: '¥1,800.00' })).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Owed ¥100.00' })).toBeVisible();
});
