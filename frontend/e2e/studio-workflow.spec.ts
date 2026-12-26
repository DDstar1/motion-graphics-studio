import { expect, test } from "@playwright/test";

test("signed-out visitors are directed to sign in before using the studio", async ({
  page,
}) => {
  await page.goto("/studio");
  await expect(page).toHaveURL(/\/$/);
  await page
    .getByRole("button", { name: "Create my first video", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const section of [
  "library",
  "voices",
  "background-sounds",
  "ai-edits",
  "video-enhance",
  "describe",
]) {
  test(`the ${section} URL resolves and preserves the sign-in requirement`, async ({
    page,
  }) => {
    const response = await page.goto(`/studio/${section}`);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/$/);
    const reloaded = await page.goto(`/studio/${section}`);
    expect(reloaded?.status()).toBe(200);
    await expect(page).toHaveURL(/\/$/);
  });
}

test("unknown studio sections show the missing-page screen", async ({
  page,
}) => {
  await page.goto("/studio/not-a-real-section");
  await expect(
    page.getByRole("heading", { name: "404", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
});

test("the bright contact layout fits a narrow viewport and keeps contact links usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/contact");
  await expect(
    page.getByRole("heading", { name: "Bring your idea to motion." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Business email/ }),
  ).toHaveAttribute("href", /^mailto:support@weavemotion.xyz/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
