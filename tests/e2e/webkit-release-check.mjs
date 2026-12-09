// Focused WebKit release smoke test, using a disposable instance with demo data.
import assert from "node:assert/strict";
import { webkit, devices } from "playwright";

const base = process.env.BASE || "http://127.0.0.1:3157";
const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(`${base}/#/brew/guide`);
  await page.getByRole("tab", { name: "Espresso", exact: true }).click();
  await page.locator("#cv-value").fill("85");
  await page.getByRole("status").filter({ hasText: "outside" }).waitFor();
  await page.getByTestId("converter-results").waitFor();
  assert.ok(await page.getByTestId("converter-results").locator("li").count());
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Freeze…" }).click();
  await page.getByTestId("storage-dialog").waitFor();
  assert.equal(await page.getByTestId("storage-dialog").locator('input[type="datetime-local"]').count(), 1);
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: innerWidth }));
  assert.ok(widths.page <= widths.viewport, `horizontal overflow: ${JSON.stringify(widths)}`);
  assert.deepEqual(errors, []);
  console.log("WebKit: converter warning and results, freeze dialog, mobile overflow, and page errors passed.");
} finally {
  await ctx.close();
  await browser.close();
}
