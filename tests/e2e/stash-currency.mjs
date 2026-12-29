// Run against a disposable demo-data instance.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3172";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const settings = (c) => page.request.put(`${base}/api/settings`, { data: { currency: c } });
let draft = {};
try {
  await page.route("**/api/import/link", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, message: "Imported", fields: ["name", "price"], draft: { name: "Imported lot", ...draft } }) }));
  const open = async () => {
    await page.goto(`${base}/#/brew/stash`); await page.reload();
    await page.getByRole("button", { name: "Add a bag" }).click(); await page.getByTestId("add-new").click();
    await page.getByTestId("bag-import").click();
  await page.locator("#bf-link").fill("https://roaster.example/products/morning");
  };
  const fetchIt = () => page.getByRole("button", { name: "Fetch", exact: true }).click();
  const price = () => page.locator("#bf-price").inputValue();
  const note = (re) => page.getByTestId("import-price").getByText(re).waitFor();

  // Settings: pick pounds. Prices already saved keep their number, and it asks first.
  await page.request.post(`${base}/api/inventory`, { data: { name: "Priced lot", roaster: "Example Roasters", price: 18, amountG: 250 } });
  await page.goto(`${base}/#/more/settings/brewing-units`);
  const pick = page.locator("#pref-currency");
  await pick.waitFor(); assert.equal(await pick.inputValue(), "USD");
  let said = ""; page.once("dialog", (d) => { said = d.message(); d.dismiss(); });
  await pick.selectOption("GBP"); assert.match(said, /Nothing is converted/); assert.equal(await pick.inputValue(), "USD", "cancelled: still dollars");
  page.once("dialog", (d) => d.accept());
  await pick.selectOption("GBP"); await page.getByText("Prices are now in GBP").waitFor(); assert.equal(await pick.inputValue(), "GBP");

  await open();
  assert.equal(await page.locator("#bf-price-unit").textContent(), "GBP");
  draft = { price: 25, priceCurrency: "KWD" }; await fetchIt(); await note(/no exchange rate/); assert.equal(await price(), "");
  draft = { price: 25 }; await fetchIt(); await note(/doesn't say in which currency/); assert.equal(await price(), "");
  draft = { price: 18.75, priceCurrency: "GBP", priceFrom: { amount: 25, currency: "USD", rate: 0.75, date: "2026-12-24" } };
  await fetchIt(); await page.waitForFunction(() => document.querySelector("#bf-price")?.value === "18.75"); await note(/\$25\.00, converted at the European Central Bank's rate for/);
  await page.locator("#bf-price").fill("20"); assert.equal(await price(), "20", "still yours to change");
  await page.getByTestId("fs-close").or(page.getByRole("button", { name: "Back" })).first().click().catch(() => {});

  // Every place a price shows.
  await page.goto(`${base}/#/brew/insights/overview`); await page.reload();
  await page.getByText("£").first().waitFor(); assert.equal(await page.getByText("$", { exact: false }).count(), 0, "no dollar signs left");
  await settings("JPY"); await open(); await page.locator("#bf-price-unit").getByText("JPY").waitFor();
  console.log("Currency: the setting asks and relabels, imports convert or say why not, and Insights follows it.");
} finally { await settings("USD").catch(() => {}); await browser.close(); }
