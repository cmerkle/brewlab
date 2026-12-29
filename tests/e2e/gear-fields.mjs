// The gear editor's lists (a brewer's sizes, a grinder's versions): a box per entry, add and remove, saved without the empty ones;
// and what an Aiden says instead of "Brews by itself". Run against an install with demo data: BASE=… node gear-fields.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175", shots = process.env.SHOTS;
const api = async (m, p, b) => { const r = await fetch(`${base}/api/${p}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); assert.ok(r.ok, `${m} ${p}: ${r.status}`); return r.json(); };
const variants = async (id) => (await api("GET", "gear")).find((g) => g.id === id).variants;
const aiden = await api("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
const drip = await api("POST", "gear", { name: "Example Drip", type: "brewer", category: "batch-brewer", defaultMethod: "batch" });
const mill = await api("POST", "gear", { name: "Example Mill", type: "grinder", units: "clicks", variants: ["Gen 1", "Gen 2"] });
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const list = page.getByTestId("ge-var"), add = page.getByTestId("ge-var-add"), focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.dataset.testid);
const open = async (id, tab = "brewers") => {
  await page.goto(`${base}/#/brew/gear/${tab}`);
  await page.reload();
  await page.getByTestId(`gear-${id}`).getByRole("button", { name: "Edit" }).click();
  await page.locator("#ge-name").waitFor();
};
const save = async () => { await page.getByRole("button", { name: "Save", exact: true }).click(); await page.locator("#ge-name").waitFor({ state: "detached" }); };
try {
  await open(aiden.id);
  const fits = page.getByTestId("ge-fits");
  assert.deepEqual(await fits.locator("select").evaluateAll((x) => x.map((i) => i.value)), ["ss", "wedge-2", "batch", "basket-8-12"], "each basket beside its filter");
  assert.match(await page.getByTestId("ge-automatic-fixed").innerText(), /^Brews by itself\s+Yes$/);
  await fits.scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: `${shots}/gear-fields.png` });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing runs off a small phone");
  await save();
  assert.deepEqual(await variants(aiden.id), ["Single-serve basket", "Batch basket"], "saving changes nothing");
  // Another filter for one basket, and one that goes in both.
  await open(aiden.id);
  await page.getByTestId("ge-fits-add").click(); await page.locator("#ge-fits-2").selectOption("cone-02"); await page.locator("#ge-fits-2-basket").selectOption("ss");
  await page.locator("#ge-fits-1").selectOption("basket-4-6"); await save();
  assert.deepEqual((await api("GET", "gear")).find((g) => g.id === aiden.id).filterFits, [{ fit: "wedge-2", methods: ["pourover"] }, { fit: "basket-4-6", methods: ["batch"] }, { fit: "cone-02", methods: ["pourover"] }], "another shape stays in its basket");

  await open(drip.id);
  assert.equal(await list.locator("input").count(), 0);
  assert.equal(await page.getByTestId("ge-automatic-fixed").count(), 0, "another brewer keeps the Yes / No setting");
  await add.click();
  await page.waitForFunction(() => document.activeElement?.id === "ge-var-0");
  await page.keyboard.type("Small, 4 cups"); // a comma is part of the name now
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.id === "ge-var-1");
  await page.keyboard.type("  Large ");
  await add.click();
  await save();
  assert.deepEqual(await variants(drip.id), ["Small, 4 cups", "Large"], "each box is one entry, trimmed, the empty one left out");
  await open(drip.id);
  await page.getByRole("button", { name: "Remove Small, 4 cups" }).click();
  assert.equal(await focused(), "ge-var-add", "focus stays in the list");
  await save();
  assert.deepEqual(await variants(drip.id), ["Large"]);

  await open(mill.id, "grinders");
  await page.getByRole("button", { name: "Remove Gen 1" }).click();
  await page.getByRole("button", { name: "Remove Gen 2" }).click();
  await save();
  assert.deepEqual(await variants(mill.id), [], "a grinder's cleared versions stay cleared");
  assert.deepEqual(errors, []);
  console.log("gear-fields: sizes and versions add, remove and save");
} finally { await browser.close(); }
