import { expect, test } from '@playwright/test';

test('landing page shows brand and exact footer credit without github attribution', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Developed and maintained by Veera Pradeepthi Kamichetty', { exact: true })).toBeVisible();
  await expect(page.locator('footer a[href*="github.com"]')).toHaveCount(0);
});

test('login shows three categories, forgot password link, and never offers admin self-registration', async ({ page }) => {
  await page.goto('/login');
  for (const c of ['Student', 'Operator', 'Official']) {
    await expect(page.getByRole('radio', { name: new RegExp(c) })).toBeVisible();
  }
  await expect(page.getByRole('radio', { name: /admin/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Forgot password/i })).toBeVisible();
  await page.getByRole('link', { name: /Forgot password/i }).click();
  await expect(page).toHaveURL(/\/forgot-password/);
  await expect(page.getByRole('heading', { name: /Reset your password/i })).toBeVisible();
});

test('register uses OTP institutional verification and admin-assisted recovery modal', async ({ page }) => {
  await page.goto('/register');
  await expect(page.getByRole('heading', { name: /Create your account/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Send verification code/i })).toBeVisible();
  await page.getByRole('button', { name: /Email missing or outdated/i }).click();
  await expect(page.getByRole('heading', { name: /Administrator-assisted verification/i })).toBeVisible();
});

test('help, privacy policy, and terms of use pages render cleanly', async ({ page }) => {
  await page.goto('/help');
  await expect(page.getByRole('heading', { name: /How Campus Presence works/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Report a problem/i })).toBeVisible();

  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: /Privacy Policy/i })).toBeVisible();

  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: /Terms of Use/i })).toBeVisible();
});

test('protected routes redirect unauthenticated visitors to login', async ({ page }) => {
  for (const path of ['/dashboard', '/directory', '/programs', '/admin', '/availability', '/operator', '/calendar']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
});
