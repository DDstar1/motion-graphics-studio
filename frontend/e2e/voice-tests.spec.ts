import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("public voice tests preserve the selected cut and export four workflows", async ({ page, baseURL }) => {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL!).origin ? route.continue() : route.abort();
  });
  await page.goto("/tests");
  await expect(page.getByRole("heading", {name:"The blue ribbon"})).toBeVisible();
  const projects = page.getByRole("navigation", { name: "Test projects" }).getByRole("button");
  await expect(projects).toHaveCount(8);
  await page.getByRole("button", { name: /The good news/ }).click();
  const quote = await page.locator("blockquote").innerText();
  for (let i = 0; i < 8; i++) {
    await projects.nth(i).click();
    await expect(projects.nth(i)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("blockquote")).toHaveText(quote);
  }
  await expect(page.getByRole("button", {name:"Next clip"})).toBeDisabled();
  await page.getByRole("button", {name:"Previous clip"}).click();
  await expect(page.locator("blockquote")).toContainText("Oga");
  await page.locator("summary").click();
  await expect(page.locator("details")).toContainText("<Audio 1>");
  await expect.poll(() => page.locator("audio").evaluate(el => (el as HTMLAudioElement).duration)).toBeCloseTo(8, 1);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name:"Project JSON" }).click();
  const project = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(project.id).toBe("5090-nvfp4");
  expect(project.clips).toHaveLength(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
