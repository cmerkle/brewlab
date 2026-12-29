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
  // Always the currency's decimals: in the box, on the coffee page and in Insights' tiles.
  await settings("USD");
  const lot = await (await page.request.post(`${base}/api/inventory`, { data: { name: "Cents lot", roaster: "Example Roasters", price: 285.8, amountG: 250, purchaseDate: new Date().toISOString().slice(0, 10) } })).json();
  await page.request.post(`${base}/api/gear`, { data: { name: "Example Machine", type: "other", kind: "Kettle", price: 12345.5, acquiredDate: "2026-11-02" } });
  await page.goto(`${base}/#/brew/stash/bag-${lot.id}`); await page.reload(); await page.getByText("$285.80").first().waitFor();
  await page.getByRole("button", { name: /^More actions/ }).first().click(); await page.getByRole("menuitem", { name: /Edit/ }).click();
  await page.locator("#bf-price").waitFor(); assert.equal(await price(), "285.80");
  await page.locator("#bf-price").fill("18"); assert.equal(await price(), "18", "as typed while typing"); await page.locator("#bf-price").blur(); assert.equal(await price(), "18.00");
  page.once("dialog", (d) => d.accept()); await page.getByRole("button", { name: "Back", exact: true }).click(); await page.locator("#bf-price").waitFor({ state: "detached" });
  for (const [w, h] of [[375, 667], [466, 678], [1280, 800]]) {
    await page.setViewportSize({ width: w, height: h }); await page.goto(`${base}/#/brew/insights/overview`); await page.reload();
    const tile = page.getByTestId("kpi-gear-cost"); await tile.getByText("$12,345.50").waitFor(); await tile.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
    // The text itself, against the tile's inner edge: a box can fit while its text spills out.
    const fit = await tile.locator(".num").evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect(), box = e.parentElement, b = box.getBoundingClientRect(); return { height: t.height, over: t.right - (b.right - parseFloat(getComputedStyle(box).paddingRight)) }; });
    assert.ok(fit.height < 40 && fit.over <= 0.5, `${w}px: the amount stays on one line inside its tile (${JSON.stringify(fit)})`);
    if (process.env.SHOTS) { await page.screenshot({ path: `${process.env.SHOTS}/money-${w}.png` }); await page.getByTestId("chart-cum-spend").scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/money-${w}-chart.png` }); }
  }
  await settings("JPY"); await open(); await page.locator("#bf-price-unit").getByText("JPY").waitFor();
  console.log("Currency: the setting asks and relabels, imports convert or say why not, and Insights follows it.");
} finally { await settings("USD").catch(() => {}); await browser.close(); }
