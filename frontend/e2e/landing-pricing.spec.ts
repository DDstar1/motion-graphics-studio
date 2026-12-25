import { expect, test } from "@playwright/test";

test("shows fixed clip and motion graphics prices", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await expect(page.getByText("₦100")).toBeVisible();
  await expect(page.getByText("₦200")).toBeVisible();
  await expect(page.getByText("₦500")).toBeVisible();
  await expect(page.getByText("8 free story clips")).toBeVisible();
});

test("uses USD prices for visitors outside Nigeria", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-vercel-ip-country": "US" });
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await expect(page.getByText("$0.07")).toBeVisible();
  await expect(page.getByText("$0.13")).toBeVisible();
  await expect(page.getByText("$0.33")).toBeVisible();
});
