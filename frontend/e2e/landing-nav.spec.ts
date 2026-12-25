import { expect, test } from "@playwright/test";

test("opens the mobile navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByLabel("Launches October 6")).toBeVisible();
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByRole("link", { name: "Join the waitlist" })).toBeVisible();
  const backdrop = page.getByRole("button", { name: "Close navigation menu" }).first();
  await expect(backdrop).toBeVisible();
  await expect(backdrop).toHaveCSS("background-color", "rgba(8, 18, 12, 0.62)");
  await backdrop.click({ position: { x: 4, y: 400 } });
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
  await expect(backdrop).toHaveCount(0);
});

test("keeps navigation available after visitors leave the top of the landing page", async ({ page }) => {
  await page.goto("/");

  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toHaveCSS("position", "relative");

  await page.waitForTimeout(100);
  await page.evaluate(() => {
    window.scrollTo(0, 240);
    document.dispatchEvent(new Event("scroll"));
  });
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  await expect.poll(() => navigation.evaluate((element) => getComputedStyle(element).position)).toBe("fixed");
  await expect(navigation).toHaveCSS("top", "0px");

  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => navigation.evaluate((element) => getComputedStyle(element).position)).toBe("relative");
});

test("keeps desktop account actions in an account menu beside the navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");

  await expect(page.getByLabel(/ClipWeave launch countdown/)).toBeVisible();
  const accountMenu = page.getByRole("button", { name: "Open account menu" });
  await accountMenu.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Create account", exact: true })).toBeVisible();
});
