import { expect, test } from "@playwright/test";

test.describe("landing-page reasons carousel", () => {
  test("accepts manual navigation", async ({ page }) => {
    await page.goto("/");

    const carousel = page.getByRole("region", {
      name: "Reasons to choose ClipWeave",
    });
    const position = page.getByText(/^\d \/ 6$/);

    await carousel.scrollIntoViewIfNeeded();
    await expect(carousel.locator(".swiper-initialized")).toBeVisible();
    await expect(carousel.getByRole("article")).toHaveCount(6);
    const before = await position.textContent();

    await page.getByRole("button", { name: "Next reason" }).click();
    await expect(position).not.toHaveText(before ?? "");
    const afterNext = await position.textContent();

    await page.getByRole("button", { name: "Previous reason" }).click();
    await expect(position).toHaveText(before ?? "");
    expect(afterNext).not.toBe(before);
  });

  test("advances automatically", async ({ page }) => {
    await page.goto("/");

    const carousel = page.getByRole("region", {
      name: "Reasons to choose ClipWeave",
    });
    const position = page.getByText(/^\d \/ 6$/);

    await carousel.scrollIntoViewIfNeeded();
    await expect(carousel.locator(".swiper-initialized")).toBeVisible();
    const before = await position.textContent();
    const track = carousel.locator(".swiper-wrapper");
    const transformBefore = await track.getAttribute("style");
    await expect.poll(() => position.textContent(), { timeout: 7_000 }).not.toBe(before);
    await expect.poll(() => track.getAttribute("style"), { timeout: 7_000 }).not.toBe(transformBefore);
  });
});
