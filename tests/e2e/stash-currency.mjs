// Run against a disposable demo-data instance.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3172";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
let currency = "CAD";
try {
  await page.route("**/api/import/link", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, message: "Imported", fields: ["name", "price"], draft: { name: "Morning Lot", price: 25, ...(currency ? { priceCurrency: currency } : {}) } }) }));
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click().then(() => page.getByTestId("add-new").click());
  await page.locator("#bf-link").fill("https://roaster.example/products/morning");
  const fetchButton = page.getByRole("button", { name: "Fetch", exact: true });
  await fetchButton.click();
  await page.getByTestId("import-result").getByText(/source didn't confirm a USD price/).waitFor();
  assert.equal(await page.locator("#bf-price").inputValue(), "");
  currency = "";
  await fetchButton.click();
  await page.getByTestId("import-result").getByText(/source didn't confirm a USD price/).waitFor();
  assert.equal(await page.locator("#bf-price").inputValue(), "");
  currency = "USD";
  await fetchButton.click();
  await page.waitForFunction(() => document.querySelector("#bf-price")?.value === "25");
  assert.equal(await page.getByLabel("Price (USD)").inputValue(), "25");
  console.log("Stash leaves non-USD and unknown currency blank and imports confirmed USD prices.");
} finally { await browser.close(); }
