import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { Cookie: 'mittally_locale=en' } });

test('M1 end-to-end: create account, record purchase & refund with inline tag, view totals, reload', async ({
	page
}) => {
	// 1. Start on Register (empty state prompts to create an account)
	await page.goto('/', { waitUntil: 'networkidle' });
	await expect(page.getByRole('link', { name: 'Go to Accounts' })).toBeVisible();

	// 2. Create a Cash (Debit card) account with opening balance 500.00
	await page.getByRole('link', { name: 'Go to Accounts' }).click();
	await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

	await page.getByLabel('Account name').fill('Main Debit');
	await page.getByLabel('Opening balance (CNY)').fill('500.00');
	await page.getByRole('button', { name: 'Create account' }).click();

	await expect(page.getByRole('cell', { name: 'Main Debit' })).toBeVisible();
	await expect(page.getByRole('cell', { name: '¥500.00' }).first()).toBeVisible();

	// 3. Click Main Debit in the sidebar to open its account register and record a purchase of 100.00
	await page
		.getByRole('link', { name: /Main Debit/ })
		.first()
		.click();
	await expect(page.getByRole('heading', { name: 'Main Debit' })).toBeVisible();
	await page.getByRole('button', { name: '+ Add transaction' }).click();
	const entryForm = page.getByRole('region', { name: 'Record transaction' });
	await entryForm.getByLabel('Amount (CNY)').fill('100.00');
	await entryForm.getByLabel('Payee').fill('Hotel');
	await entryForm.getByRole('textbox', { name: 'Tags' }).fill('Trip2026');
	await entryForm.getByRole('button', { name: 'Add tag' }).click();
	await entryForm.getByRole('button', { name: 'Save & add another' }).click();

	await expect(page.getByRole('cell', { name: 'Hotel', exact: true })).toBeVisible();
	await expect(page.getByRole('cell', { name: '-¥100.00' })).toBeVisible();

	// 4. Record a refund of 20.00 with the same tag (case-variant "trip2026" selects existing)
	await entryForm.getByRole('radiogroup', { name: 'Direction' }).getByText('Money in').click();
	await entryForm.getByLabel('Amount (CNY)').fill('20.00');
	await entryForm.getByLabel('Payee').fill('Hotel');
	await entryForm.getByRole('textbox', { name: 'Tags' }).fill('trip2026');
	await expect(entryForm.getByText('Will select existing tag "Trip2026"')).toBeVisible();
	await entryForm.getByRole('button', { name: 'Add tag' }).click();
	await entryForm.getByRole('button', { name: 'Record transaction' }).click();

	await expect(page.getByRole('cell', { name: '+¥20.00' })).toBeVisible();

	// 5. Click the Trip2026 tag to open tag totals
	await page.getByRole('link', { name: 'Trip2026' }).first().click();
	await expect(page.getByRole('heading', { name: 'Trip2026' })).toBeVisible();
	await expect(page.getByTestId('tag-scope')).toContainText('All accounts');
	await expect(page.getByTestId('tag-scope')).toContainText('All dates');
	await expect(page.getByTestId('tag-money-out')).toHaveText('¥100.00');
	await expect(page.getByTestId('tag-money-in')).toHaveText('¥20.00');
	await expect(page.getByTestId('tag-net')).toHaveText('-¥80.00');
	await expect(page.getByTestId('tag-counts')).toHaveText('2 / 2');

	// 6. Reload and verify all tag totals and transactions persist
	await page.reload();
	await expect(page.getByTestId('tag-money-out')).toHaveText('¥100.00');
	await expect(page.getByTestId('tag-money-in')).toHaveText('¥20.00');
	await expect(page.getByTestId('tag-net')).toHaveText('-¥80.00');
	await expect(page.getByTestId('tag-counts')).toHaveText('2 / 2');

	// 7. Verify account balance persisted (500 - 100 + 20 = 420.00)
	await page.getByRole('link', { name: 'Accounts' }).click();
	await expect(page.getByRole('cell', { name: '¥420.00' })).toBeVisible();
});
