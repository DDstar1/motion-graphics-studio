import { expect, test } from "@playwright/test";
import {
  motionAgentGuide,
  visualBriefExample,
} from "../src/lib/motion-prompt-guide";

test("landing copy leads with the brand outcome and the signup action still works", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /Get your\s*brand\s*noticed\./,
  );
  await page.getByRole("button", { name: "Create my first video" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "See what’s possible" }).click();
  await expect(page).toHaveURL(/#examples$/);
});

test("the guide copies the full technical instructions, not just the introduction", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/guide");
  await page
    .getByRole("button", { name: "Copy agent instructions", exact: true })
    .click();
  await expect(
    page.getByText("Paste this into your AI agent to begin.", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    motionAgentGuide,
  );
});

test("clipboard denial leaves readable instructions and a plain-text alternative", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Clipboard blocked");
        },
      },
    });
  });
  await page.goto("/guide");
  await page
    .getByRole("button", { name: "Copy agent instructions", exact: true })
    .click();
  await expect(page.getByText(/Clipboard unavailable/)).toBeVisible();
  await expect(page.locator("pre").first()).toHaveText(motionAgentGuide);
  await expect(
    page.getByRole("link", { name: "Open plain text" }),
  ).toHaveAttribute("href", "/guide/prompt");
});

test("the worked example opens and can be copied separately", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/guide");
  await page
    .getByText("Read the complete three-scene brief", { exact: true })
    .click();
  await expect(page.locator("details pre")).toBeVisible();
  await page
    .getByRole("button", { name: "Copy example brief", exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    visualBriefExample,
  );
});

test("agents can fetch the same guide as plain text without signing in", async ({
  request,
}) => {
  const response = await request.get("/guide/prompt");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/plain");
  expect(await response.text()).toBe(motionAgentGuide);
});

test("the headline and technical guide fit a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  for (const route of ["/", "/guide"]) {
    await page.goto(route);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const heading = page.getByRole("heading", { level: 1 });
    expect(await heading.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    );
  }
});
