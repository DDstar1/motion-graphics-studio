import { expect, test } from "@playwright/test";
import { buildVersionPlayerFixture } from "./support/version-player-fixture.mjs";

let fixture: { bundle: string; html: string };
test.beforeAll(async ({}, worker) => {
  fixture = await buildVersionPlayerFixture(worker.workerIndex, { portrait: true });
});
test.beforeEach(async ({ page }) => {
  await page.route("http://localhost/__version_player__/**", (route) =>
    route.fulfill({
      contentType: route.request().url().endsWith("bundle.js")
        ? "application/javascript"
        : "text/html",
      body: route.request().url().endsWith("bundle.js")
        ? fixture.bundle
        : fixture.html,
    }),
  );
  await page.goto("http://localhost/__version_player__/");
  await expect(
    page.getByRole("button", { name: "Full view", exact: true }),
  ).toBeVisible();
});

test("preview uses the increased 320px height and editing-aware full-view control", async ({
  page,
}) => {
  await expect(
    page.getByRole("button", { name: "Edit this version" }),
  ).toBeInViewport();
  await expect(page.locator(".motion-version-preview")).toHaveCSS(
    "height",
    "320px",
  );
  await expect(page.locator(".motion-version-card")).toHaveCSS(
    "max-height",
    "450px",
  );
  await expect(page.locator(".motion-version-preview")).toHaveAttribute(
    "controlslist",
    "nofullscreen",
  );
});

test("an open edit and its draft survive full view, further typing and Escape", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Edit this version" }).click();
  await page
    .getByRole("textbox", { name: "Version changes" })
    .fill("Make the logo larger.");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Video version 1" });
  await expect(modal).toBeVisible();
  await expect(
    modal.getByRole("textbox", { name: "Version changes" }),
  ).toHaveValue("Make the logo larger.");
  await modal
    .getByRole("textbox", { name: "Version changes" })
    .fill("Make the logo larger and hold the last frame.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Version changes" }),
  ).toHaveValue("Make the logo larger and hold the last frame.");
  await expect(
    page.getByRole("button", { name: "Full view", exact: true }),
  ).toBeFocused();
});

test("inactive editing stays inactive on close; edits started inside stay active", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Close full view" }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Edit this version" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("textbox")
    .fill("Change the headline colour.");
  await page.getByRole("button", { name: "Close full view" }).click();
  await expect(page.getByRole("textbox")).toHaveValue(
    "Change the headline colour.",
  );
});

test("cancelling in full view also leaves inline editing inactive", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Edit this version" }).click();
  await page.getByRole("textbox").fill("A draft to cancel.");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel edit" })
    .click();
  await page.getByRole("button", { name: "Close full view" }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Edit this version" }),
  ).toBeVisible();
});

test("native full screen contains the editor and keeps the draft after exiting", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page.getByRole("button", { name: "Enter full screen" }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.className))
    .toBe("motion-version-surface");
  await page.getByRole("button", { name: "Edit this version" }).click();
  await page.getByRole("textbox").fill("Keep this edit through full screen.");
  await page.getByRole("button", { name: "Exit full screen" }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await expect(page.getByRole("textbox")).toHaveValue(
    "Keep this edit through full screen.",
  );
  await page.getByRole("button", { name: "Close full view" }).click();
  await expect(page.getByRole("textbox")).toHaveValue(
    "Keep this edit through full screen.",
  );
});

test("full-screen rejection keeps the full view and editor usable", async ({
  page,
}) => {
  await page.evaluate(() => {
    HTMLElement.prototype.requestFullscreen = async () => {
      throw new Error("Not supported");
    };
  });
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page.getByRole("button", { name: "Enter full screen" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Full screen is unavailable",
  );
  await page.getByRole("button", { name: "Edit this version" }).click();
  await page.getByRole("textbox").fill("Still editable.");
});

test("the playback position is carried into full view and back", async ({
  page,
}) => {
  const inline = page.locator(".motion-version-preview");
  await expect
    .poll(() =>
      inline.evaluate((video) => (video as HTMLVideoElement).readyState),
    )
    .toBeGreaterThanOrEqual(1);
  await inline.evaluate((video) => {
    (video as HTMLVideoElement).currentTime = 0.8;
  });
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const expanded = page.getByRole("dialog").locator("video");
  await expect
    .poll(() =>
      expanded.evaluate((video) => (video as HTMLVideoElement).currentTime),
    )
    .toBeCloseTo(0.8, 1);
  await expanded.evaluate((video) => {
    (video as HTMLVideoElement).currentTime = 1.6;
  });
  await page.getByRole("button", { name: "Close full view" }).click();
  await expect
    .poll(() =>
      inline.evaluate((video) => (video as HTMLVideoElement).currentTime),
    )
    .toBeCloseTo(1.6, 1);
});

for (const editing of [false, true]) {
  test(`portrait full view uses the available stage height (${editing ? 'editing' : 'watching'})`, async ({ page }) => {
    if (editing) await page.getByRole('button', { name: 'Edit this version', exact: true }).click();
    await page.getByRole('button', { name: 'Full view', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const video = dialog.locator('video');
    await expect.poll(() => video.evaluate(node => (node as HTMLVideoElement).videoHeight)).toBeGreaterThan(0);
    const size = await video.evaluate(node => {
      const video = node as HTMLVideoElement, bounds = video.getBoundingClientRect(), stage = video.parentElement!.getBoundingClientRect();
      const displayedHeight = Math.min(bounds.height, bounds.width * video.videoHeight / video.videoWidth);
      return { displayedHeight, stageHeight: stage.height, videoHeight: bounds.height };
    });
    expect(size.displayedHeight).toBeGreaterThan(size.stageHeight * 0.9);
    expect(size.videoHeight).toBeGreaterThan(size.stageHeight * 0.9);
    await expect(video).toHaveCSS('object-fit', 'contain');
    if (editing) await expect(dialog.getByRole('textbox')).toBeVisible();
  });
}
