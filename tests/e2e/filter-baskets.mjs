// Filters on a brewer with two baskets: another basket takes another filter (Brew setup, the recipe editor, past brews), the library names
// the basket, a brew under way keeps its filter through a reload, and the Filters tab imports.
// BASE=http://localhost:3103 node filter-baskets.mjs (an install with demo data)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103", shots = process.env.SHOTS;
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status} ${r.ok ? "" : await r.text()}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const picked = (id) => page.locator(id).evaluate((s) => s.selectedOptions[0].textContent);
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const fits = async (name) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(w[0] <= w[1], `${name}: nothing runs off the side`); if (shots) await page.screenshot({ path: `${shots}/baskets-${name}.png` }); };
try {
  for (const f of await send("GET", "/filters")) await send("DELETE", `/filters/${f.id}`);
  const aiden = (await send("GET", "/gear")).find((g) => g.catalogId === "fellow-aiden") ?? await send("POST", "/gear/from-catalog", { catalogId: "fellow-aiden" });

  // The library and the list say which basket.
  await go("brew/gear/filters");
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-import").waitFor();
  await page.getByTestId("add-new").click();
  const lib = page.getByTestId("filter-library");
  await lib.getByText(/fits your Fellow Aiden's single-serve basket/).first().waitFor();
  await lib.getByText(/fits your Fellow Aiden's batch basket/).first().waitFor();
  await lib.locator('[data-lib="fellow-aiden"]').first().scrollIntoViewIfNeeded();
  await fits("library");
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();
  const by = Object.fromEntries((await send("GET", "/filters/catalog")).filters.find((f) => f.id === "fellow-aiden").sizes.map((s) => [s.fits.join() === "wedge-2" ? "ss" : "batch", s.label]));
  const small = await send("POST", "/filters/from-catalog", { catalogId: "fellow-aiden", size: by.ss }), large = await send("POST", "/filters/from-catalog", { catalogId: "fellow-aiden", size: by.batch });
  await go("brew/gear/filters");
  await page.getByTestId(`filter-${small.id}`).getByText(/single-serve basket/).first().waitFor();
  await fits("list");

  // Brew setup: the batch basket takes the other filter, and switching back brings the recipe's.
  const recipe = await send("POST", "/recipes", { name: "Example single", brewerId: aiden.id, method: "pourover", doseG: 25, waterG: 400, tempC: 94, steps: [{ atSec: 0, label: "Bloom", targetWaterG: 75 }, { atSec: 45, label: "Pulse 1", targetWaterG: 400 }], filters: [{ id: small.id }] });
  const row = page.getByTestId(`recipe-${recipe.id}`);
  await go("brew/recipes");
  await row.getByTestId("recipe-brew").click();
  await page.locator("#sd-filter").waitFor();
  assert.equal(await picked("#sd-filter"), small.name);
  await page.getByTestId("sd-basket-batch").click();
  assert.equal(await picked("#sd-filter"), large.name);
  await page.getByTestId("sd-basket-ss").click();
  assert.equal(await picked("#sd-filter"), small.name);
  // One picked for this basket doesn't follow to the other.
  await page.selectOption("#sd-filter", "none"); await page.selectOption("#sd-filter", String(small.id));
  await page.getByTestId("sd-basket-batch").click();
  assert.equal(await picked("#sd-filter"), large.name);
  await page.locator("#sd-filter").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300); await fits("setup");
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();

  // The recipe editor does the same, and keeps the first one for when you switch back.
  await row.getByTestId("recipe-toggle").click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#re-filter").waitFor();
  await page.getByTestId("re-basket-batch").click();
  assert.equal(await picked("#re-filter"), large.name);
  await page.getByTestId("re-basket-ss").click();
  assert.equal(await picked("#re-filter"), small.name);
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();

  // Past brews: only the basket it goes in, also when every brew used the other one, and the brews are listed first.
  await send("POST", "/brews", { brewerId: aiden.id, method: "batch", doseG: 50, waterG: 800, coffee: "Example Batch" });
  const past = async (f) => { await page.getByTestId(`filter-${f.id}`).getByRole("button", { name: /^More actions/ }).click(); await page.getByTestId("filter-past").click(); await page.selectOption("#pb-brewer", aiden.id); };
  await page.evaluate(() => { location.hash = "#/brew/gear/filters"; });
  await page.reload();
  await past(small);
  assert.equal(await page.locator("#pb-method").inputValue(), "pourover");
  await page.getByRole("button", { name: "No brews to set" }).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();
  await past(large);
  await page.getByTestId("past-list").getByText("Example Batch").waitFor();
  await page.waitForTimeout(400); await fits("past");
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();

  // Under way: a brew logged elsewhere with another filter doesn't change this one's.
  const v60 = (await send("GET", "/recipes")).find((r) => r.brewerId && r.brewerId !== aiden.id && r.method === "pourover");
  const { filters: _f, ...rest } = v60;
  await send("PUT", `/recipes/${v60.id}`, { ...rest, filters: null });
  const [a, b] = [await send("POST", "/filters", { name: "Example A", material: "paper", fits: [] }), await send("POST", "/filters", { name: "Example B", material: "paper", fits: [] })];
  const log = (f, ms) => send("POST", "/brews", { brewerId: v60.brewerId, method: "pourover", doseG: 15, waterG: 250, brewedAt: new Date(Date.now() + ms).toISOString(), filters: [{ id: f.id }] });
  await log(a, -1000);
  await go("brew/recipes");
  await page.getByTestId(`recipe-${v60.id}`).getByTestId("recipe-brew").click();
  await page.locator("#sd-filter").waitFor();
  assert.equal(await picked("#sd-filter"), "Example A");
  assert.equal(await page.getByTestId("sd-filter-more").innerText(), "+ Add another");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  await log(b, 0);
  await page.reload();
  await page.getByTestId("timer-filter").waitFor();
  assert.equal(await page.getByTestId("timer-filter").innerText(), "Example A");
  // The recipe editor: another brewer that the filter doesn't go in lets go of it.
  const pourOver = (await send("GET", "/gear")).find((g) => g.catalogId === "hario-v60-02");
  await go("brew/recipes");
  // The running timer saves itself as the page goes, so it's cleared until it stays gone.
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => { sessionStorage.clear(); localStorage.removeItem("brewlab.activeBrew"); }); await page.reload();
    await page.getByRole("button", { name: "New recipe" }).waitFor({ state: "attached" });
    if (!await page.evaluate(() => localStorage.getItem("brewlab.activeBrew"))) break;
  }
  await page.getByRole("button", { name: "New recipe" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#re-brewer").selectOption(aiden.id);
  await page.locator("#re-filter").selectOption(String(large.id));
  await page.locator("#re-brewer").selectOption(pourOver.id);
  assert.notEqual(await picked("#re-filter"), large.name);

  assert.deepEqual(errors, []);
  console.log("filter-baskets OK");
} finally { await browser.close(); }
