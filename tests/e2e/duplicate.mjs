// Duplicate in every ⋯ menu: a new entry's editor, filled in from the original; nothing is saved until Save.
// BASE=http://localhost:3103 node duplicate.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status} ${await r.clone().text()}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/dup-${name}.png` }); } };
/** Empty is empty, whether it's null, [] or left out. */
const tidy = (v) => Array.isArray(v) ? (v.length ? v.map(tidy) : undefined) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)]).filter(([, x]) => x !== undefined)) : v === "" ? undefined : v ?? undefined;
/** Everything but `skip` is as in the original. */
const same = (copy, from, skip, what) => { for (const k of Object.keys(from)) if (!skip.includes(k)) assert.deepEqual(tidy(copy[k]), tidy(from[k]), `${what}: ${k}`); };
const duplicate = async (card) => { await card.locator(".menu button").first().click(); await page.getByTestId("duplicate").dispatchEvent("click"); await page.locator(".fullscreen").waitFor(); };
/** Opens the copy, leaves it (nothing made), opens it again and saves: the one new entry. */
const copyOf = async (list, card, name, save = "Save") => {
  const before = await send("GET", list);
  await duplicate(card); await shot(name);
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();
  assert.equal((await send("GET", list)).length, before.length, `${name}: nothing is saved by opening it`);
  await duplicate(card);
  await page.getByRole("button", { name: save, exact: true }).click(); await gone();
  const after = (await send("GET", list)).filter((x) => !before.some((y) => y.id === x.id));
  assert.equal(after.length, 1, `${name}: one new entry`);
  const was = (await send("GET", list)).filter((x) => x.id !== after[0].id);
  return { made: after[0], untouched: JSON.stringify(was.map((x) => x.id).sort()) === JSON.stringify(before.map((x) => x.id).sort()) };
};
const MADE = ["id", "name", "createdAt", "updatedAt"];
try {
  // Gear, one of each: from the library (still linked), your own, and an accessory.
  const owned = { acquiredDate: "2026-01-05", price: 120.5, retiredDate: null };
  let gear = await send("GET", "/gear");
  const grinder = gear.find((g) => g.type === "grinder" && g.library), brewer = gear.find((g) => g.type === "brewer" && g.library);
  assert.ok(grinder && brewer);
  await send("PUT", `/gear/${grinder.id}`, { ...grinder, ...owned, care: undefined, details: "Kept on the left" });
  const mine = await send("POST", "/gear", { name: "Example Mill", type: "grinder", brand: "Example", units: "clicks", grindRanges: { methods: { pourover: { low: 10, high: 20 } }, min: 0, max: 40, step: 1 }, coffeejsonId: null, ...owned });
  const scale = await send("POST", "/gear", { name: "Example Scale", type: "other", kind: "Scale", brand: "Example", url: "https://example.com/scale", details: "0.1 g", ...owned });
  for (const [tab, id, what] of [["grinders", grinder.id, "library grinder"], ["brewers", brewer.id, "library brewer"], ["grinders", mine.id, "own grinder"], ["accessories", scale.id, "accessory"]]) {
    const from = (await send("GET", "/gear")).find((g) => g.id === id);
    await go(`brew/gear/${tab}`);
    const { made } = await copyOf("/gear", page.getByTestId(`gear-${id}`), what.replace(" ", "-"));
    same(made, from, [...MADE, "acquiredDate", "retiredDate", "ownerId", "builtin"], what);
    assert.equal(made.name, `${from.name} (Copy)`); assert.equal(made.acquiredDate, null);
  }
  // A second copy is numbered.
  await go("brew/gear/accessories");
  assert.equal((await copyOf("/gear", page.getByTestId(`gear-${scale.id}`), "again")).made.name, "Example Scale (Copy 2)");

  const paper = await send("POST", "/filters", { name: "Example Cone", brand: "Example", material: "paper", color: "white", size: "02", fits: brewer.filterFits.slice(0, 1).map((x) => x.fit), packSize: 100, notes: "Rinse", price: 9.5, acquiredDate: "2026-02-03" });
  await send("PUT", `/filters/${paper.id}/stock`, { add: 40 }).catch(() => {});
  await send("PUT", `/filters/${paper.id}`, { ...paper, count: 12 });
  await go("brew/gear/filters");
  const f = (await copyOf("/filters", page.getByTestId(`filter-${paper.id}`), "filter")).made, was = (await send("GET", "/filters")).find((x) => x.id === paper.id);
  same(f, was, [...MADE, "acquiredDate", "packs", "left", "ownerId", "stockCount", "stockFrom"], "filter");
  assert.equal(f.left, 100, "a new pack is a full one"); assert.equal(was.left, 12); assert.equal(f.acquiredDate, null);

  const water = (await send("GET", "/water"))[0];
  await go("brew/water");
  same((await copyOf("/water", page.getByTestId(`water-${water.id}`), "water", "Save water")).made, water, [...MADE, "usage", "catalogId", "catalogVersion", "ownerId"], "water");

  const bag = (await send("GET", "/inventory")).find((b) => b.status === "open") ?? (await send("GET", "/inventory"))[0];
  await go("brew/stash");
  const copy = (await copyOf("/inventory", page.getByTestId(`bag-${bag.id}`), "bag", "Save bag").catch(async (e) => { console.log(await page.locator(".fullscreen footer, .fullscreen .fs-footer").allInnerTexts()); throw e; })).made;
  assert.equal(copy.name, bag.name); assert.equal(copy.status, "unopened"); assert.equal(copy.rating, null);

  // A recipe opens in the editor; its favorite star stays with the original.
  const recipe = (await send("GET", "/recipes")).find((r) => r.steps.length > 1 && r.grinderId && r.mine !== false);
  await send("PATCH", `/recipes/${recipe.id}/favorite`, { favorite: true });
  await go("brew/recipes");
  const row = page.getByTestId(`recipe-${recipe.id}`);
  await row.getByTestId("recipe-toggle").click();
  const r = (await copyOf("/recipes", row, "recipe", "Save recipe")).made;
  same(r, { ...recipe, favorite: false }, [...MADE, "starter", "coffeejson", "fromCoffeeJson", "templateId"], "recipe");
  assert.equal(r.name, `${recipe.name} (Copy)`);
  // Still there, as typed, after the page reloads (a phone folding).
  await duplicate(row);
  await page.locator("#re-name").fill("Example duplicate"); await page.waitForTimeout(400); await page.reload();
  await page.locator("#re-name").waitFor();
  assert.equal(await page.locator("#re-name").inputValue(), "Example duplicate");
  await page.getByRole("button", { name: "Save recipe", exact: true }).click(); await gone();
  same((await send("GET", "/recipes")).find((x) => x.name === "Example duplicate"), { ...recipe, favorite: false }, [...MADE, "starter", "coffeejson", "fromCoffeeJson", "templateId"], "reloaded recipe");

  // A brew: how it was made comes along, dated today; how it turned out doesn't.
  const made = await send("POST", "/brews", { recipeId: recipe.id, recipeName: recipe.name, brewerId: recipe.brewerId, method: recipe.method, grinderId: recipe.grinderId, grindSetting: recipe.grindSetting, inventoryId: bag.id, coffee: bag.name,
    doseG: 17, waterG: 272, tempC: 91, totalTimeSec: 201, targetSec: 190, steps: [{ label: "Bloom", targetWaterG: 50, atSec: 0, detail: null }, { label: "Pour", targetWaterG: 272, atSec: 40, detail: null }],
    rating: 4.5, notes: "Sweet", tasteTags: ["Sweet"], sliders: { body: 4 }, brewedAt: "2026-03-02T12:00:00.000Z" });
  await go("brew/log");
  const from = (await send("GET", "/brews")).find((b) => b.id === made.id);
  await page.getByTestId(`brew-${made.id}`).scrollIntoViewIfNeeded();
  const b = (await copyOf("/brews", page.getByTestId(`brew-${made.id}`), "brew", "Save brew")).made;
  for (const k of ["recipeId", "recipeName", "brewerId", "method", "grinderId", "grindSetting", "inventoryId", "coffee", "doseG", "waterG", "tempC", "totalTimeSec", "targetSec", "filters", "waterId", "drink"]) assert.deepEqual(b[k], from[k], `brew: ${k}`);
  assert.deepEqual(b.steps.map((s) => [s.label, s.targetWaterG, s.atSec]), from.steps.map((s) => [s.label, s.targetWaterG, s.atSec]), "its own pours, not the recipe's");
  assert.equal(new Date(b.brewedAt).toDateString(), new Date().toDateString());
  assert.equal(b.rating, null); assert.ok(!b.notes && !b.tasteTags?.length && !Object.keys(b.sliders ?? {}).length && !b.photos?.length, "how it turned out starts empty");
  // The brew's page offers it too.
  await go(`brew/log/brew-${made.id}`);
  await page.getByRole("button", { name: "More actions for this brew" }).click();
  await page.getByTestId("duplicate").click();
  await page.getByRole("heading", { name: "Duplicate brew" }).waitFor();
  assert.equal(await page.locator("#bl-dose").inputValue(), "17");
  assert.deepEqual(errors, []);
  console.log("ok duplicate");
} finally { await browser.close(); }
