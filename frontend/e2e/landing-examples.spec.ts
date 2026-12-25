import { expect, test } from "@playwright/test";

test("shows a playable finished example and two studio entry points", async ({ page }) => {
  // Reduced motion pauses the examples carousel's autoplay, so the front card stays put.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "networkidle" });
  const examples = page.locator("#examples");
  await examples.scrollIntoViewIfNeeded();
  const preview = examples.getByLabel("Play Clip 1 from Last Train in Kyoto");
  await expect(preview).toBeVisible();
  await expect(preview.locator("source")).toHaveAttribute("src", "/api/showcase/preview?slug=last-train-in-kyoto&clip=1");
  const clip2 = examples.getByRole("button", { name: "Clip 2" });
  await clip2.click();
  await expect(clip2).toHaveAttribute("aria-pressed", "true");
  await expect(examples.getByRole("button", { name: "Clip 1" })).toHaveAttribute("aria-pressed", "false");
  const fullClip = examples.getByRole("button", { name: "Full clip" });
  await fullClip.click();
  await expect(fullClip).toHaveAttribute("aria-pressed", "true");
  await expect(examples.getByLabel("Play the full story from Last Train in Kyoto").locator("source"))
    .toHaveAttribute("src", "/api/showcase/preview?slug=last-train-in-kyoto&clip=0");
  // Only the front card is exposed; the card behind it is inert until chosen.
  await expect(examples.getByRole("button", { name: "Open studio" })).toHaveCount(1);
  await examples.getByRole("tab", { name: "Show The Light Still On" }).click();
  await expect(examples.getByRole("heading", { name: "The Light Still On" })).toBeVisible();
  await expect(examples.getByRole("button", { name: "Open studio" })).toHaveCount(1);
  await examples.getByRole("button", { name: "Next example project" }).click();
  await expect(examples.getByRole("heading", { name: "Last Train in Kyoto" })).toBeVisible();
});
