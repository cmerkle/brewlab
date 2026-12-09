// Run against a disposable install with fictional demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
let release;
try {
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/ai")), page.goto(`${base}/#/brew/stash`)]);
  await page.locator('[data-testid^="bag-"]').first().waitFor();
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  assert.equal(await page.getByRole("menuitem", { name: "Recommend a brew…" }).count(), 0, "no AI provider: the menu item is hidden");
  await page.keyboard.press("Escape");
  await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })); // the button needs an AI provider
  await page.route("**/api/inventory/*/recommend-brew", async (route) => {
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ json: { name: "Late response" } }).catch(() => {});
  });
  await page.reload();
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByRole("button", { name: "Creating recommendation…" }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  release();
  await page.getByTestId("recommend-brew-form").waitFor({ state: "detached" });
  await page.waitForTimeout(500);
  assert.equal(await page.getByRole("dialog").count(), 0, "a late AI reply must not reopen setup");
  console.log("Cancelling an in-flight recommendation ignores late responses.");
} finally { if (release) release(); await browser.close(); }
