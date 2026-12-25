import { expect, test } from '@playwright/test';

test('contact page explains ClipWeave and provides the business email', async ({ page }) => {
  await page.goto('/contact');

  await expect(page.getByRole('heading', { name: 'Make the next story yours.' })).toBeVisible();
  await expect(page.getByText('Seen one of our story videos on Facebook or TikTok?')).toBeVisible();
  await expect(page.getByRole('link', { name: 'support@clipweave.xyz' })).toHaveAttribute(
    'href',
    /mailto:support@clipweave\.xyz/,
  );
  await expect(page.getByRole('link', { name: /Message ClipWeave/ })).toHaveAttribute(
    'href',
    'https://wa.me/2348151725194',
  );
  await expect(page.getByRole('link', { name: /Open ClipWeave/ })).toHaveAttribute('href', '/studio');
  await expect(page.getByRole('navigation', { name: 'Policies' }).getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
});

test('places shared policy links in two columns on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/contact');

  const policies = page.getByRole('navigation', { name: 'Policies' });
  await expect(policies).toHaveCSS('display', 'grid');
  await expect.poll(() => policies.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2);
});
