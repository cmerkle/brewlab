// Run against a disposable demo-data install.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3167";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  let release;
  await page.route("**/api/import/link", async route => {
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, message: "Imported", fields: ["name", "roaster", "price"], aiFields: ["price", "roaster"], draft: { name: "Imported name", roaster: "Search roaster", price: 25, priceCurrency: "USD" } }) });
  });
  await page.goto(`${base}/#/discover/refresh`);
  await page.getByRole("button", { name: "Add candidate", exact: true }).click();
  await page.locator("#c-link").fill("https://roaster.example/products/morning");
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await page.locator("#c-name").fill("My name");
  await page.locator("#c-price").fill("33");
  release();
  await page.getByTestId("cand-link-result").waitFor();
  assert.equal(await page.locator("#c-name").inputValue(), "My name");
  assert.equal(await page.locator("#c-price").inputValue(), "33");
  assert.match(await page.getByTestId("cand-link-result").innerText(), /AI web search reported: USD price, roaster/);
  page.once("dialog", d => d.accept());
  await page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click().then(() => page.getByTestId("add-new").click());
  await page.getByTestId("bag-import").click();
  await page.locator("#bf-link").fill("https://roaster.example/products/morning");
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await page.locator("#bf-name").fill("My bag");
  release();
  await page.getByTestId("import-result").waitFor();
  assert.equal(await page.locator("#bf-name").inputValue(), "My bag");
  assert.match(await page.getByTestId("import-result").innerText(), /AI web search reported: price, roaster/);
  console.log("Fetch preserves edits made while waiting and identifies AI fields on both screens.");
} finally { await browser.close(); }
