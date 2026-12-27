import { expect, test } from "@playwright/test";

async function openShowcase(page: import("@playwright/test").Page) {
  // Keep verification independent of the external video host. Playback tests use silent synthetic streams.
  await page.route("**/videos/showcase/**", (route) => route.abort());
  await page.goto("/");
  const showcase = page.getByRole("region", {
    name: "Video showcase",
    exact: true,
  });
  await showcase.scrollIntoViewIfNeeded();
  await expect(showcase).toBeInViewport({ ratio: 0.35 });
  await page.mouse.move(0, 0);
  return showcase;
}

test("auto-slide moves continuously rather than in six-second steps", async ({ page }) => {
  await page.clock.install();
  const showcase = await openShowcase(page);
  const track = showcase.locator("[data-showcase-track]");
  const initial = await track.evaluate(node => node.scrollLeft);
  await page.clock.runFor(500);
  const first = await track.evaluate(node => node.scrollLeft);
  await page.clock.runFor(500);
  const second = await track.evaluate(node => node.scrollLeft);
  expect(first - initial).toBeGreaterThan(10);
  expect(second - first).toBeGreaterThan(10);
  expect(Math.abs((first - initial) - (second - first))).toBeLessThan(5);
});

test("the continuous loop recycles offscreen cards without duplicates or a visible jump", async ({ page }) => {
  await page.clock.install();
  const showcase = await openShowcase(page);
  const track = showcase.locator("[data-showcase-track]");
  const original = await track.locator("article").first().getAttribute("aria-label");
  for (let cycle = 0; cycle < 5; cycle++) {
    const before = await track.evaluate(node => {
      const first = node.children[0] as HTMLElement, second = node.children[1] as HTMLElement;
      const step = second.offsetLeft - first.offsetLeft;
      node.scrollLeft = step - 2;
      node.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      return second.getBoundingClientRect().left;
    });
    await page.clock.runFor(1000);
    const after = await track.locator("article").first().evaluate(node => node.getBoundingClientRect().left);
    expect(Math.abs(after - before)).toBeLessThan(15);
    await expect(showcase.locator("video")).toHaveCount(5);
  }
  await expect(track.locator("article").first()).toHaveAttribute("aria-label", original!);
});

test("manual controls and the automatic-sliding pause button work", async ({
  page,
}) => {
  await page.clock.install();
  const showcase = await openShowcase(page);
  await showcase
    .getByRole("button", { name: "Pause automatic sliding" })
    .click();
  await showcase.getByRole("button", { name: "Next showcase" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show Tradologie" }),
  ).toHaveAttribute("aria-current", "true");
  await showcase.getByRole("button", { name: "Show GlowUp Skincare" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show GlowUp Skincare" }),
  ).toHaveAttribute("aria-current", "true");
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.mouse.move(0, 0);
  await page.clock.fastForward(13000);
  await expect(
    showcase.getByRole("button", { name: "Show GlowUp Skincare" }),
  ).toHaveAttribute("aria-current", "true");
  await showcase.getByRole("button", { name: "Previous showcase" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show Tradologie" }),
  ).toHaveAttribute("aria-current", "true");
});

test("playing a second video pauses the first and playback stops automatic advance", async ({
  page,
}) => {
  await page.clock.install();
  const showcase = await openShowcase(page);
  await page.evaluate(async () => {
    const videos = Array.from(
      document.querySelectorAll<HTMLVideoElement>(
        '[aria-roledescription="carousel"] video',
      ),
    );
    for (const video of videos) {
      video.querySelectorAll("source").forEach((source) => source.remove());
      video.removeAttribute("src");
      video.load();
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#f06b3d";
      ctx.fillRect(0, 0, 32, 32);
      video.srcObject = canvas.captureStream(5);
      ctx.fillRect(0, 0, 31, 31);
    }
    await videos[0].play();
  });
  await expect(showcase.locator("video").nth(0)).toHaveJSProperty(
    "paused",
    false,
  );
  await showcase
    .locator("video")
    .nth(1)
    .evaluate((video) => (video as HTMLVideoElement).play());
  await expect(showcase.locator("video").nth(0)).toHaveJSProperty(
    "paused",
    true,
  );
  await expect(showcase.locator("video").nth(1)).toHaveJSProperty(
    "paused",
    false,
  );
  await page.clock.fastForward(13000);
  await expect(
    showcase.getByRole("button", { name: "Show Charlie’s Gym" }),
  ).toHaveAttribute("aria-current", "true");
  await showcase.getByRole("button", { name: "Next showcase" }).click();
  for (const video of await showcase.locator("video").all())
    await expect(video).toHaveJSProperty("paused", true);
});

test("reduced motion disables automatic movement but preserves navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  const showcase = await openShowcase(page);
  await expect(
    showcase.getByRole("button", {
      name: "Automatic sliding disabled by reduced motion",
    }),
  ).toBeDisabled();
  await page.clock.fastForward(13000);
  await expect(
    showcase.getByRole("button", { name: "Show Charlie’s Gym" }),
  ).toHaveAttribute("aria-current", "true");
  await showcase.getByRole("button", { name: "Next showcase" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show Tradologie" }),
  ).toHaveAttribute("aria-current", "true");
});

test("showcases use portrait frames and include the SwiftHaul video", async ({
  page,
}) => {
  const showcase = await openShowcase(page);
  await expect(
    showcase.getByRole("button", { name: "Show SwiftHaul" }),
  ).toBeVisible();
  await showcase.getByRole("button", { name: "Show SwiftHaul" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show SwiftHaul" }),
  ).toHaveAttribute("aria-current", "true");
  const video = showcase
    .getByRole("group", { name: "4 of 5: SwiftHaul" })
    .locator("video");
  await expect(video.locator("source")).toHaveAttribute(
    "src",
    /showcase\/swifthaul\.mp4$/,
  );
  await expect(video).toHaveAttribute(
    "poster",
    "/landing/motion/swifthaul.jpg",
  );
  const ratio = await video.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width / rect.height;
  });
  expect(ratio).toBeCloseTo(9 / 16, 2);
  await expect(video).toHaveCSS("object-fit", "contain");
  await showcase.getByRole("button", { name: "Show AuraSound" }).click();
  await expect(
    showcase.getByRole("button", { name: "Show AuraSound" }),
  ).toHaveAttribute("aria-current", "true");
  const auraVideo = showcase
    .getByRole("group", { name: "5 of 5: AuraSound" })
    .locator("video");
  await expect(auraVideo.locator("source")).toHaveAttribute(
    "src",
    /showcase\/aurasound\.mp4$/,
  );
  await expect(auraVideo).toHaveAttribute("poster", "/landing/motion/aurasound.jpg");
});

test("the hero pause control also pauses the added decorative motion", async ({
  page,
}) => {
  await page.goto("/");
  const graphic = page.locator('svg[viewBox="0 0 120 120"]');
  await expect(graphic).toHaveCSS("animation-play-state", "running");
  await page.getByRole("button", { name: "Pause hero animation" }).click();
  await expect(graphic).toHaveCSS("animation-play-state", "paused");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(graphic).toHaveCSS("animation-name", "none");
});
