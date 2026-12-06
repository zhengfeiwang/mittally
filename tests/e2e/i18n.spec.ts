import { expect, test } from '@playwright/test';

test('defaults to Simplified Chinese and toggles to English persistently across reload', async ({
	page
}) => {
	// Fresh context with no locale cookie -> Simplified Chinese by default
	await page.goto('/', { waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { name: '记账' })).toBeVisible();
	await expect(page.getByRole('link', { name: '账户', exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: '报表', exact: true })).toBeVisible();
	await expect(page.getByTestId('locale-toggle')).toHaveText('EN');

	// Switch to English
	await page.getByTestId('locale-toggle').click();
	await expect(page.getByRole('heading', { name: 'Register' })).toBeVisible();
	await expect(page.getByTestId('locale-toggle')).toHaveText('中文');

	// Reload -> stays English via cookie
	await page.reload({ waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { name: 'Register' })).toBeVisible();

	// Switch back to Chinese
	await page.getByTestId('locale-toggle').click();
	await expect(page.getByRole('heading', { name: '记账' })).toBeVisible();
});
