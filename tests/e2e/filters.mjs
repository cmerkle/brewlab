// Gear → Filters: from the library (what fits your brewers first), a filter of your own, and the shapes a brewer takes.
//   BASE=http://127.0.0.1:3103 node filters.mjs   (an install with demo data)
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3103";
const get = async (u) => (await fetch(`${base}/api${u}`)).json();
const browser = await chromium.launch();
const page = await (await browser.newContext(devices["iPhone 13"])).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const asked = []; let answer = true;
page.on("dialog", (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
const back = () => page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();
try {
  for (const f of await get("/filters")) await fetch(`${base}/api/filters/${f.id}`, { method: "DELETE" }); // the demo's: start without any
  await page.goto(`${base}/#/brew/gear`);
  await page.getByTestId("gear-tab-filters").click();
  await page.getByTestId("filters-empty").getByRole("button", { name: "Add from the library" }).click();
  const lib = page.getByTestId("filter-library");
  await lib.locator("li").first().waitFor();
  assert.equal(await lib.locator('[data-lib="hario-v60-white"]').getByRole("button").count(), 1, "only the size your brewers take");
  assert.equal(await lib.locator('[data-lib="cafec-abaca-deep-27"]').count(), 0);
  await lib.getByRole("searchbox").fill("deep 27");
  await page.getByTestId("filter-lib-empty").getByRole("button", { name: /Show all/ }).click();
  await lib.locator('[data-lib="cafec-abaca-deep-27"]').waitFor();
  await lib.getByRole("searchbox").fill("hario v60 white 03");
  assert.deepEqual(await lib.locator('[data-lib="hario-v60-white"]').getByRole("button").allInnerTexts(), ["Add"], "a size search finds that size only");
  const facts = (id) => lib.locator(`[data-lib="${id}"]`);
  assert.match(await facts("hario-v60-white").innerText(), /03 · packs of 40 or 100\s*Product page\s*Add$/);
  assert.match(await facts("hario-v60-white").getByRole("link").getAttribute("href"), /^https:/);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await lib.getByRole("searchbox").fill("aeropress paper");
  assert.match(await facts("aeropress-paper").innerText(), /Standard · fits your AeroPress · packs of 350\s*Product page\s*Add\s*XL · packs of 200\s*Product page\s*Add$/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/filter-lib-sizes.png` });
  await lib.getByRole("searchbox").fill("cafec t-");
  await page.getByRole("button", { name: "Fits my brewers" }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/filter-lib-one.png` });
  await page.getByRole("button", { name: "All", exact: true }).click();
  await lib.getByRole("searchbox").fill("hario white");
  // Saved by the server's answer: loading the list again isn't needed, so a lost connection can't make a second one.
  await page.route("**/api/filters", (r) => (r.request().method() === "GET" ? r.abort() : r.continue()));
  await lib.getByRole("button", { name: "Add Hario V60 White 02" }).focus();
  await page.keyboard.press("Enter");
  await lib.getByRole("button", { name: "Add another Hario V60 White 02" }).waitFor();
  assert.equal(await lib.getByRole("button", { name: "Add Hario V60 White 03" }).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Add another Hario V60 White 02", "the keyboard keeps its place");
  assert.match(await lib.locator('[data-lib="hario-v60-white"]').innerText(), /✓ Added/);
  // A second one of the same is asked about first, and shapes are found by name.
  answer = false;
  await lib.getByRole("button", { name: "Add another Hario V60 White 02" }).click();
  assert.match(asked.at(-1) ?? "", /already in your filters\. Add another\?/); answer = true;
  await lib.getByRole("searchbox").fill("cone 02");
  assert.ok(await lib.locator('[data-lib="hario-v60-white"]').count(), "a shape's name finds what fits it");
  await back();
  const all = await get("/filters"), [f] = all;
  assert.equal(all.length, 1);
  const card = page.getByTestId(`filter-${f.id}`);
  assert.match(await card.innerText(), /White paper · fits Hario V60 02/, "folded: one line about it");
  await card.getByTestId("gear-toggle").click();
  assert.match(await card.innerText(), /White paper[\s\S]*Size\s*02[\s\S]*Cone 02[\s\S]*Fits your[\s\S]*Hario V60 02/);

  // Edit it, then one of your own.
  await card.getByRole("button", { name: "Edit" }).click();
  await page.fill("#fe-name", "Tabbed Hario 02");
  await page.fill("#fe-pack", "100");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "Tabbed Hario 02" }).waitFor();
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Give the filter a name.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "fe-name", "the missing name gets the focus");
  await page.fill("#fe-name", "Mesh cone");
  assert.equal(await page.locator("#fe-color").count(), 1);
  await page.selectOption("#fe-material", "metal");
  assert.equal(await page.locator("#fe-color").count(), 0, "color is asked for paper only");
  answer = false;
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await page.inputValue("#fe-name"), "Mesh cone", "unsaved edits are asked about"); answer = true;
  await page.selectOption("#fe-material", "metal");
  await page.selectOption("#fe-shape", "cone-02");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "Mesh cone" }).waitFor();
  await page.unroute("**/api/filters");
  const mine = (await get("/filters")).find((x) => x.name === "Mesh cone");
  assert.deepEqual([mine.material, mine.fits], ["metal", ["cone-02"]]);

  // A brewer's shapes in the gear editor: the filter follows.
  const v60 = (await get("/gear")).find((g) => g.catalogId === "hario-v60-02" || g.id === "hario-v60-02");
  await page.getByTestId("gear-tab-brewers").click();
  await page.getByTestId(`gear-${v60.id}`).getByTestId("gear-toggle").click();
  assert.match(await page.getByTestId(`gear-${v60.id}`).getByTestId("takes-filters").innerText(), /Cone 02/);
  await page.getByTestId("gear-tab-filters").click();
  const aiden = await (await fetch(`${base}/api/gear/from-catalog`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "fellow-aiden" }) })).json();
  await page.reload(); await page.getByTestId("gear-tab-brewers").click();
  await page.getByTestId(`gear-${aiden.id}`).getByTestId("gear-toggle").click();
  assert.match(await page.getByTestId(`gear-${aiden.id}`).getByTestId("takes-filters").innerText(), /Single-serve · Wedge #2 \(102\)\n+Batch · Basket, 8–12 cups/);
  await page.getByTestId(`gear-${v60.id}`).getByRole("button", { name: "Edit" }).click();
  assert.equal(await page.locator("#ge-fits-0").inputValue(), "cone-02");
  const width = page.viewportSize().width;
  for (const el of await page.getByTestId("ge-fits").locator("select, button").all()) { const r = await el.boundingBox(); assert.ok(r.x >= 0 && r.x + r.width <= width - 8, `runs off the screen: ${JSON.stringify(r)}`); }
  await page.selectOption("#ge-fits-0", "cone-03");
  assert.equal(await page.locator("#ge-fits-0-method").count(), 0, "a brewer only lists its shapes");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#ge-name").waitFor({ state: "detached" });
  assert.deepEqual((await get("/gear")).find((g) => g.id === v60.id).filterFits, [{ fit: "cone-03" }]);
  await page.getByTestId(`gear-${aiden.id}`).getByRole("button", { name: "Edit" }).click();
  assert.equal(await page.locator('[id^="ge-baskets-group"], [data-testid^="ge-baskets-group"]').locator("input:not(.num), select").evaluateAll((l) => l.map((e) => e.value).join()), "Single-serve,ss,wedge-2,Batch,batch,basket-8-12", "the Aiden's are in their baskets");
  assert.equal(await page.getByTestId("ge-var").locator("input").count(), 0, "and the baskets aren't listed a second time");
  await page.getByTestId("ge-baskets").scrollIntoViewIfNeeded(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fits-aiden.png` });
  await page.locator("#ge-details").fill("Edited"); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.locator("#ge-name").waitFor({ state: "detached" });
  assert.deepEqual((await get("/gear")).find((g) => g.id === aiden.id).filterFits, [{ fit: "wedge-2", methods: ["pourover"] }, { fit: "basket-8-12", methods: ["batch"] }], "an edit keeps what the library knows");
  await page.getByTestId("gear-tab-filters").click();
  await card.waitFor();
  assert.doesNotMatch(await card.innerText(), /Hario V60 02/);

  await card.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await card.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Add gear" }).click();
  assert.match(await page.getByTestId("add-new").innerText(), /^Filter library/);
  await page.getByTestId("add-new").click();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await lib.getByRole("button", { name: "Add Hario V60 White 02" }).waitFor(); // removed: no tick any more
  await back();
  assert.equal((await get("/filters")).length, 1);

  // Leaving Gear while it offers a new brewer's recipes (a tapped notification) goes where you were going, not back to the brewer's tab.
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  await back();
  await page.getByTestId("gear-tab-brewers").click();
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  await page.fill("#ge-name", "Test programmable");
  await page.selectOption("#ge-cat", "batch-brewer");
  await page.selectOption("#ge-dm", "batch");
  await page.selectOption("#ge-profiles", "aiden");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("dialog", { name: /Recipes for Test programmable/ }).waitFor();
  await page.goto(`${base}/#/more/settings/brewing-adjust`);
  await page.getByTestId("dose-nudge-settings").waitFor();
  assert.equal(new URL(page.url()).hash, "#/more/settings/brewing-adjust");
  assert.deepEqual(errors, []);
  console.log("filters: all checks passed");
} finally { await browser.close(); }
