import { expect, test } from '@playwright/test';

// A fresh browser context is always signed out.
test.describe('signed-out visitors', () => {
  for (const path of ['/admin', '/admin/voices']) {
    test(`${path} looks like a missing page`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByText('This page could not be found.')).toBeVisible();
      await expect(page.getByText('ClipWeave Admin')).toHaveCount(0);
    });
  }

  test('the admin access check returns 404', async ({ request }) => {
    expect((await request.get('/api/admin/access')).status()).toBe(404);
    expect((await request.get('/api/admin/access', { headers: { Authorization: 'Bearer invalid' } })).status()).toBe(404);
  });

  for (const path of ['/api/admin/audience', '/api/admin/accounts/00000000-0000-4000-8000-000000000000']) {
    test(`${path} does not disclose account data without owner authentication`, async ({ request }) => {
      const attempts: Record<string, string>[] = [{}, { Authorization: 'Bearer invalid' }];
      for (const headers of attempts) {
        const response = await request.get(path, { headers });
        expect(response.status()).toBe(404);
        expect(response.headers()['cache-control']).toContain('no-store');
      }
    });
  }

  for (const path of ['/studio', '/studio/projects/00000000-0000-0000-0000-000000000000']) {
    test(`${path} redirects to the homepage`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/$/);
    });
  }

  test('the homepage offers sign in, not log out', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Log out' })).toHaveCount(0);
  });
});
