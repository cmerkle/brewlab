// Run against a disposable demo-data install: BASE=http://127.0.0.1:3167 node import-rate-limit.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3167";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const link = "https://roaster.example/products/morning";
const product = "Coffee: Morning Lot\nRoaster: Example Roasters\nOrigin: Ethiopia\nProcess: Washed\nTasting notes: peach, jasmine";
try {
  await page.route("**/api/import/link", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: false, rateLimited: true, message: "The roaster's site returned HTTP 429." }) }));
  const checkRow = async () => {
    const measures = await page.locator(".import-link-row").evaluate(el => { const input = el.querySelector("input").getBoundingClientRect(); const button = el.querySelector("button").getBoundingClientRect(); return { inputRight: input.right, buttonLeft: button.left, buttonRight: button.right, width: innerWidth, whitespace: getComputedStyle(el.querySelector("button")).whiteSpace }; });
    assert.ok(measures.inputRight <= measures.buttonLeft && measures.buttonRight <= measures.width && measures.whitespace === "nowrap", JSON.stringify(measures));
  };
  await page.goto(`${base}/#/discover/refresh`);
  await page.getByRole("button", { name: "Add candidate", exact: true }).click();
  await page.locator("#c-link").fill(link);
  await checkRow();
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await page.locator("#c-product-text").fill(product);
  await page.getByRole("button", { name: "Fill from pasted details" }).click();
  await page.waitForFunction(() => document.querySelector("#c-name")?.value === "Morning Lot");
  assert.equal(await page.locator("#c-url").inputValue(), link);
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click().then(() => page.getByTestId("add-new").click());
  await page.getByTestId("bag-import").click();
  await page.locator("#bf-link").fill(link);
  await checkRow();
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await page.locator("#bf-product-text").fill(product);
  await page.getByRole("button", { name: "Fill from pasted details" }).click();
  await page.waitForFunction(() => document.querySelector("#bf-name")?.value === "Morning Lot");
  assert.equal(await page.locator("#bf-url").inputValue(), link);
  console.log("Both import screens keep Fetch on one line and fill pasted details after a 429.");
} finally { await browser.close(); }
